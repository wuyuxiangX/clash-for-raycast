import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import {
  BIN_PATH,
  CONFIG_PATH,
  LAUNCHD_LABEL,
  LOG_ERR,
  LOG_OUT,
  PLIST_PATH,
  SUPPORT_DIR,
} from "./paths";

const execFileAsync = promisify(execFile);

function guiDomain(): string {
  return `gui/${process.getuid!()}`;
}

function buildPlist(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${BIN_PATH}</string>
    <string>-d</string>
    <string>${SUPPORT_DIR}</string>
    <string>-f</string>
    <string>${CONFIG_PATH}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${LOG_OUT}</string>
  <key>StandardErrorPath</key>
  <string>${LOG_ERR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
</dict>
</plist>
`;
}

export async function isLoaded(): Promise<boolean> {
  try {
    await execFileAsync("launchctl", [
      "print",
      `${guiDomain()}/${LAUNCHD_LABEL}`,
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function install(): Promise<void> {
  await mkdir(dirname(PLIST_PATH), { recursive: true });
  await writeFile(PLIST_PATH, buildPlist(), "utf-8");
  // bootstrap fails if already loaded; bootout first and ignore errors
  await execFileAsync("launchctl", [
    "bootout",
    `${guiDomain()}/${LAUNCHD_LABEL}`,
  ]).catch(() => {});
  await execFileAsync("launchctl", ["bootstrap", guiDomain(), PLIST_PATH]);
}

export async function uninstall(): Promise<void> {
  await execFileAsync("launchctl", [
    "bootout",
    `${guiDomain()}/${LAUNCHD_LABEL}`,
  ]).catch(() => {});
  await rm(PLIST_PATH, { force: true });
}

export async function restart(): Promise<void> {
  await execFileAsync("launchctl", [
    "kickstart",
    "-k",
    `${guiDomain()}/${LAUNCHD_LABEL}`,
  ]);
}
