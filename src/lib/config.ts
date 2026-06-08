import { dump, load } from "js-yaml";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildConfigFromProviderNodes,
  providerKey,
  type ProviderNodes,
} from "./config-model";
import { CONFIG_PATH, PROVIDERS_DIR, SUPPORT_DIR } from "./paths";
import { getPrefs, type Prefs } from "./preferences";
import { Store, Subscription } from "./types";

export {
  AUTO_GROUP,
  MANUAL_GROUP,
  TOP_GROUP,
  providerKey,
} from "./config-model";

/**
 * Read node names from the cached provider files so custom groups can be
 * pruned of nodes that disappeared after a subscription update — a group
 * referencing an unknown proxy prevents the core from starting. Also maps
 * each node to its source subscription for the provider-priority strategy.
 * Returns null when no cache exists yet (skip pruning in that case).
 */
function readProviderNodes(subs: Subscription[]): ProviderNodes | null {
  const all = new Set<string>();
  const bySub: Record<string, Set<string>> = {};
  let anyCache = false;
  for (const sub of subs) {
    const file = join(PROVIDERS_DIR, `${providerKey(sub)}.yaml`);
    try {
      const doc = load(readFileSync(file, "utf-8")) as {
        proxies?: { name: string }[];
      };
      anyCache = true;
      bySub[sub.id] = new Set();
      for (const p of doc?.proxies ?? []) {
        all.add(p.name);
        bySub[sub.id].add(p.name);
      }
    } catch {
      // provider not downloaded yet
    }
  }
  return anyCache ? { all, bySub } : null;
}

export function buildConfig(store: Store, prefs: Prefs): object {
  const subs = store.subscriptions.filter((s) => s.enabled);
  return buildConfigFromProviderNodes(store, prefs, readProviderNodes(subs));
}

export async function writeConfig(store: Store): Promise<void> {
  await mkdir(SUPPORT_DIR, { recursive: true });
  const yaml = dump(buildConfig(store, getPrefs()), { lineWidth: -1 });
  await writeFile(CONFIG_PATH, yaml, "utf-8");
}
