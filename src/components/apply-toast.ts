import { showToast, Toast } from "@raycast/api";
import { ApplyStoreResult } from "../lib/apply-store";

type ToastHandle = Awaited<ReturnType<typeof showToast>>;

export function updateApplyStoreToast(
  toast: ToastHandle,
  result: ApplyStoreResult,
  reloadedTitle: string,
) {
  if (result.reload === "reloaded") {
    toast.title = reloadedTitle;
    return;
  }
  toast.title = "Config saved";
  toast.message = "Core is not running; changes load on next start.";
}

export async function withToast(
  title: string,
  fn: (toast: ToastHandle) => Promise<void>,
): Promise<boolean> {
  const toast = await showToast({ style: Toast.Style.Animated, title });
  try {
    await fn(toast);
    toast.style = Toast.Style.Success;
    return true;
  } catch (error) {
    toast.style = Toast.Style.Failure;
    toast.title = `${title} failed`;
    toast.message = error instanceof Error ? error.message : String(error);
    return false;
  }
}
