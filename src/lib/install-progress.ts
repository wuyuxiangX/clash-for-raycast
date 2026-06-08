import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { INSTALL_PROGRESS_PATH } from "./paths";

export type InstallProgressStatus = "running" | "success" | "failure";

export interface InstallProgress {
  status: InstallProgressStatus;
  title: string;
  detail: string;
  percent: number | null;
  startedAt: string;
  updatedAt: string;
  error?: string;
}

const RECENT_MS = 5 * 60 * 1000;
const RUNNING_STALE_MS = 30 * 60 * 1000;

export function createInstallProgress(detail: string): InstallProgress {
  const now = new Date().toISOString();
  return {
    status: "running",
    title: "Installing Clash core & geodata",
    detail,
    percent: null,
    startedAt: now,
    updatedAt: now,
  };
}

export async function readInstallProgress(): Promise<InstallProgress | null> {
  try {
    return JSON.parse(
      await readFile(INSTALL_PROGRESS_PATH, "utf-8"),
    ) as InstallProgress;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export async function writeInstallProgress(
  progress: InstallProgress,
): Promise<void> {
  await mkdir(dirname(INSTALL_PROGRESS_PATH), { recursive: true });
  await writeFile(
    INSTALL_PROGRESS_PATH,
    JSON.stringify(progress, null, 2),
    "utf-8",
  );
}

export function isVisibleInstallProgress(
  progress: InstallProgress | null | undefined,
): progress is InstallProgress {
  if (!progress) return false;
  const updatedAt = Date.parse(progress.updatedAt);
  if (!Number.isFinite(updatedAt)) return false;
  if (progress.status === "running") {
    return Date.now() - updatedAt < RUNNING_STALE_MS;
  }
  return Date.now() - updatedAt < RECENT_MS;
}

export function formatInstallProgress(progress: InstallProgress): string {
  if (progress.percent === null) return progress.detail;
  return `${progress.detail} ${progress.percent}%`;
}
