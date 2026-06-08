import { environment } from "@raycast/api";
import { homedir } from "node:os";
import { join } from "node:path";

export const SUPPORT_DIR = environment.supportPath;
export const BIN_PATH = join(SUPPORT_DIR, "mihomo");
export const CONFIG_PATH = join(SUPPORT_DIR, "config.yaml");
export const STORE_PATH = join(SUPPORT_DIR, "store.json");
export const INSTALL_PROGRESS_PATH = join(SUPPORT_DIR, "install-progress.json");
export const PROVIDERS_DIR = join(SUPPORT_DIR, "providers");
export const LOG_OUT = join(SUPPORT_DIR, "mihomo.out.log");
export const LOG_ERR = join(SUPPORT_DIR, "mihomo.err.log");

export const LAUNCHD_LABEL = "com.raycast.clash.mihomo";
export const PLIST_PATH = join(
  homedir(),
  "Library",
  "LaunchAgents",
  `${LAUNCHD_LABEL}.plist`,
);
