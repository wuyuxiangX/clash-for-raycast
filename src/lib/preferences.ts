import { getPreferenceValues } from "@raycast/api";

export interface Prefs {
  mixedPort: number;
  controllerPort: number;
  latencyTestUrl: string;
  /** Always ends with a slash; prepended to GitHub URLs as a fallback mirror. */
  downloadMirror: string;
  allowLan: boolean;
}

const DEFAULTS = {
  mixedPort: 7890,
  controllerPort: 9090,
  latencyTestUrl: "https://www.gstatic.com/generate_204",
  downloadMirror: "https://ghfast.top/",
};

function toPort(value: string | undefined, fallback: number): number {
  const n = parseInt((value ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 && n < 65536 ? n : fallback;
}

export function getPrefs(): Prefs {
  const p = getPreferenceValues<{
    mixedPort?: string;
    controllerPort?: string;
    latencyTestUrl?: string;
    downloadMirror?: string;
    allowLan?: boolean;
  }>();
  let mirror = (p.downloadMirror ?? "").trim() || DEFAULTS.downloadMirror;
  if (!mirror.endsWith("/")) mirror += "/";
  return {
    mixedPort: toPort(p.mixedPort, DEFAULTS.mixedPort),
    controllerPort: toPort(p.controllerPort, DEFAULTS.controllerPort),
    latencyTestUrl: (p.latencyTestUrl ?? "").trim() || DEFAULTS.latencyTestUrl,
    downloadMirror: mirror,
    allowLan: Boolean(p.allowLan),
  };
}
