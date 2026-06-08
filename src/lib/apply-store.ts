import { getApi } from "./api";
import { writeConfig } from "./config";
import { checkHealth } from "./health";
import { Store } from "./types";

export type ApplyStoreResult = { reload: "reloaded" | "deferred" };

/**
 * Rewrite config.yaml from the store. If the core was already reachable, reload
 * it and surface reload failures; otherwise the config is saved for next start.
 */
export async function applyStore(store: Store): Promise<ApplyStoreResult> {
  const before = await checkHealth().catch(() => undefined);
  await writeConfig(store);
  if (!before?.apiReachable) return { reload: "deferred" };
  const api = await getApi();
  await api.reload();
  return { reload: "reloaded" };
}
