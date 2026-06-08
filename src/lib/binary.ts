import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { BIN_PATH, SUPPORT_DIR } from "./paths";
import { getPrefs } from "./preferences";

const execFileAsync = promisify(execFile);

const RELEASES_API =
  "https://api.github.com/repos/MetaCubeX/mihomo/releases/latest";

// GitHub proxies tried in order after a direct connection fails. Flaky and
// rotate often, so we keep several; the user's downloadMirror pref goes first.
const BUILTIN_MIRRORS = [
  "https://ghproxy.net/",
  "https://gh-proxy.com/",
  "https://ghfast.top/",
];

function mirrorPrefixes(): string[] {
  return [...new Set([getPrefs().downloadMirror, ...BUILTIN_MIRRORS])];
}

function downloadUrl(version: string): string {
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  return `https://github.com/MetaCubeX/mihomo/releases/download/v${version}/mihomo-darwin-${arch}-v${version}.gz`;
}

export function isInstalled(): boolean {
  return existsSync(BIN_PATH);
}

export async function getInstalledVersion(): Promise<string | null> {
  if (!isInstalled()) return null;
  try {
    const { stdout } = await execFileAsync(BIN_PATH, ["-v"]);
    // e.g. "Mihomo Meta v1.19.27 darwin arm64 ..."
    const match = stdout.match(/v(\d+\.\d+\.\d+)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

const RELEASES_LATEST = "https://github.com/MetaCubeX/mihomo/releases/latest";

export async function getLatestVersion(): Promise<string> {
  // Resolve the version from the releases/latest redirect — unlike the GitHub
  // API this is not rate-limited per IP (shared proxy exits hit the limit fast).
  const candidates = [
    RELEASES_LATEST,
    ...mirrorPrefixes().map((p) => `${p}${RELEASES_LATEST}`),
  ];
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      const location = res.headers.get("location") ?? "";
      const match = location.match(/v(\d+\.\d+\.\d+)/);
      if (match) return match[1];
    } catch {
      // try next source
    }
  }
  // Fallback: GitHub API (rate-limited but works on clean IPs)
  const res = await fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok)
    throw new Error(
      `Failed to fetch the latest core version (GitHub API ${res.status})`,
    );
  const json = (await res.json()) as { tag_name: string };
  return json.tag_name.replace(/^v/, "");
}

export type ProgressFn = (label: string, percent: number | null) => void;

/**
 * Download with a connect timeout (direct GitHub hangs for minutes behind the
 * GFW before failing — abort early and fall through to the mirror) and
 * byte-level progress reporting.
 */
async function fetchBytes(
  url: string,
  label: string,
  onProgress?: ProgressFn,
): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download failed ${res.status}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  if (!res.body) return Buffer.from(await res.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress?.(
      label,
      total > 0 ? Math.round((received / total) * 100) : null,
    );
  }
  return Buffer.concat(chunks);
}

async function fetchWithMirror(
  url: string,
  label: string,
  onProgress?: ProgressFn,
): Promise<Buffer> {
  const mirrors = mirrorPrefixes();
  const candidates = [
    { url, source: "GitHub direct" },
    ...mirrors.map((p) => ({
      url: `${p}${url}`,
      source: mirrorSourceName(p),
    })),
  ];
  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    try {
      onProgress?.(`${label}: connecting to ${candidate.source}…`, null);
      return await fetchBytes(
        candidate.url,
        `${label} via ${candidate.source}`,
        onProgress,
      );
    } catch (error) {
      lastError = error;
      onProgress?.(`${label}: ${candidate.source} failed, trying next…`, null);
    }
  }
  throw new Error(
    `${label} download failed (direct connection and ${mirrors.length} mirror(s) all failed): ${lastError}`,
  );
}

function mirrorSourceName(prefix: string): string {
  try {
    return new URL(prefix).host || prefix;
  } catch {
    return prefix.replace(/\/+$/, "") || "mirror";
  }
}

/** Copy a core binary (brew/manual) to BIN_PATH so everything else has one location. */
async function adoptKernel(srcPath: string): Promise<void> {
  await mkdir(SUPPORT_DIR, { recursive: true });
  await copyFile(srcPath, BIN_PATH);
  await chmod(BIN_PATH, 0o755);
  // Gatekeeper would block a quarantined binary when launched via launchd
  await execFileAsync("xattr", ["-dr", "com.apple.quarantine", BIN_PATH]).catch(
    () => {},
  );
}

const KERNEL_LOOKUP_PATHS = [
  "/opt/homebrew/bin/mihomo",
  "/usr/local/bin/mihomo",
];

/** Locate an already-installed core binary (brew or PATH); null if none. */
export async function resolveExistingKernel(): Promise<string | null> {
  for (const candidate of KERNEL_LOOKUP_PATHS) {
    if (existsSync(candidate)) return candidate;
  }
  try {
    const { stdout } = await execFileAsync("/usr/bin/which", ["mihomo"]);
    const path = stdout.trim();
    if (path && existsSync(path)) return path;
  } catch {
    // not on PATH
  }
  return null;
}

export async function downloadKernel(
  version: string,
  onProgress?: ProgressFn,
): Promise<void> {
  const gz = await fetchWithMirror(downloadUrl(version), "Core", onProgress);
  const binary = gunzipSync(gz);
  await mkdir(SUPPORT_DIR, { recursive: true });
  await writeFile(BIN_PATH, binary);
  await chmod(BIN_PATH, 0o755);
  // Gatekeeper would block a quarantined binary when launched via launchd
  await execFileAsync("xattr", ["-dr", "com.apple.quarantine", BIN_PATH]).catch(
    () => {},
  );
}

/** Get the kernel: reuse an existing one, else download from GitHub/mirrors. */
export async function ensureKernel(onProgress?: ProgressFn): Promise<void> {
  if (isInstalled()) {
    onProgress?.("Found installed core in Raycast data directory…", null);
    return;
  }
  const existing = await resolveExistingKernel();
  if (existing) {
    onProgress?.("Found an existing core install, reusing it…", null);
    return adoptKernel(existing);
  }

  onProgress?.("Resolving latest core version…", null);
  const latest = await getLatestVersion();
  onProgress?.(`core v${latest}`, 0);
  await downloadKernel(latest, onProgress);
}

const GEODATA_FILES: Record<string, string> = {
  "GeoSite.dat":
    "https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geosite.dat",
  "geoip.metadb":
    "https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/geoip.metadb",
};

export function isGeodataInstalled(): boolean {
  return Object.keys(GEODATA_FILES).every((name) =>
    existsSync(`${SUPPORT_DIR}/${name}`),
  );
}

/**
 * Pre-download geodata so the core never has to fetch it itself —
 * its built-in downloader times out behind the GFW before the proxy is up.
 */
export async function downloadGeodata(onProgress?: ProgressFn): Promise<void> {
  await mkdir(SUPPORT_DIR, { recursive: true });
  for (const [name, url] of Object.entries(GEODATA_FILES)) {
    const data = await fetchWithMirror(url, name, onProgress);
    await writeFile(`${SUPPORT_DIR}/${name}`, data);
  }
}

/** Validate a config file with the core binary. Returns the error output, or null when valid. */
export async function testConfig(configPath: string): Promise<string | null> {
  try {
    await execFileAsync(BIN_PATH, ["-d", SUPPORT_DIR, "-t", "-f", configPath]);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
