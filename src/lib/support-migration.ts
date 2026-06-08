import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { STORE_PATH, SUPPORT_DIR } from "./paths";

const CURRENT_SLUG = "clash-for-raycast";
const LEGACY_SLUG = "clash";

function legacySupportDir(): string | null {
  if (basename(SUPPORT_DIR) !== CURRENT_SLUG) return null;
  return join(dirname(SUPPORT_DIR), LEGACY_SLUG);
}

async function copyDirContents(sourceDir: string, targetDir: string) {
  await mkdir(targetDir, { recursive: true });
  const entries = await readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    const source = join(sourceDir, entry.name);
    const target = join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirContents(source, target);
    } else if (entry.isFile() && !existsSync(target)) {
      await copyFile(source, target);
    }
  }
}

export async function migrateLegacySupportData(): Promise<void> {
  if (existsSync(STORE_PATH)) return;
  const legacyDir = legacySupportDir();
  if (!legacyDir || !existsSync(join(legacyDir, "store.json"))) return;
  await copyDirContents(legacyDir, SUPPORT_DIR);
}
