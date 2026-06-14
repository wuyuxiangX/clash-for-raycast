import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { STORE_PATH, SUPPORT_DIR } from "./paths";
import { getPrefs } from "./preferences";
import {
  normalizeCustomGroup,
  type CustomGroupInput,
} from "./store-validation";
import { migrateLegacySupportData } from "./support-migration";
import { RuntimeConfig, Store, Subscription } from "./types";

function defaultStore(): Store {
  return {
    runtime: {
      mixedPort: 7890,
      controllerPort: 9090,
      secret: randomBytes(16).toString("hex"),
    },
    subscriptions: [],
    customGroups: [],
    customRules: [],
  };
}

export async function readStore(): Promise<Store> {
  await migrateLegacySupportData();
  try {
    const raw = await readFile(STORE_PATH, "utf-8");
    const store = JSON.parse(raw) as Store;
    // migrate stores from before custom groups existed / from the filter-based format
    store.customGroups = (store.customGroups ?? []).filter(
      (g) => Array.isArray(g.nodes) && g.nodes.length > 0,
    );
    store.customGroups.forEach((g) => {
      if (g.strategy === "select") return;
      g.strategy = "url-test";
      g.preferredSubscriptionId = undefined;
    });
    store.customRules ??= [];
    return store;
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("code" in error) ||
      error.code !== "ENOENT"
    ) {
      throw error;
    }
    const store = defaultStore();
    await writeStore(store);
    return store;
  }
}

export async function writeStore(store: Store): Promise<void> {
  await mkdir(SUPPORT_DIR, { recursive: true });
  await writeFile(STORE_PATH, JSON.stringify(store, null, 2), "utf-8");
}

/**
 * Ports come from user Preferences; the secret stays in store.json so it
 * persists and is generated once. RuntimeConfig merges both.
 */
export async function getRuntime(): Promise<RuntimeConfig> {
  const store = await readStore();
  const prefs = getPrefs();
  return {
    mixedPort: prefs.mixedPort,
    controllerPort: prefs.controllerPort,
    secret: store.runtime.secret,
  };
}

export async function addSubscription(
  name: string,
  url: string,
): Promise<Store> {
  const store = await readStore();
  store.subscriptions.push({ id: randomUUID(), name, url, enabled: true });
  await writeStore(store);
  return store;
}

export async function removeSubscription(id: string): Promise<Store> {
  const store = await readStore();
  store.subscriptions = store.subscriptions.filter((s) => s.id !== id);
  await writeStore(store);
  return store;
}

export async function updateSubscription(
  id: string,
  patch: Partial<Subscription>,
): Promise<Store> {
  const store = await readStore();
  const sub = store.subscriptions.find((s) => s.id === id);
  if (sub) Object.assign(sub, patch);
  await writeStore(store);
  return store;
}

export async function saveCustomGroup(group: CustomGroupInput): Promise<Store> {
  const store = await readStore();
  const normalized = normalizeCustomGroup(group, store.customGroups);
  if (normalized.id) {
    const existing = store.customGroups.find((g) => g.id === normalized.id);
    if (!existing) throw new Error("Custom group not found");
    Object.assign(existing, normalized);
  } else {
    store.customGroups.push({ ...normalized, id: randomUUID() });
  }
  await writeStore(store);
  return store;
}

export async function removeCustomGroup(id: string): Promise<Store> {
  const store = await readStore();
  store.customGroups = store.customGroups.filter((g) => g.id !== id);
  await writeStore(store);
  return store;
}

/** Move a custom group to the front so it becomes the default PROXY route. */
export async function makeCustomGroupDefault(id: string): Promise<Store> {
  const store = await readStore();
  const idx = store.customGroups.findIndex((g) => g.id === id);
  if (idx > 0) {
    const [g] = store.customGroups.splice(idx, 1);
    store.customGroups.unshift(g);
  }
  await writeStore(store);
  return store;
}

export async function addCustomRule(rule: string): Promise<Store> {
  const store = await readStore();
  store.customRules.push(rule);
  await writeStore(store);
  return store;
}

export async function updateCustomRule(
  index: number,
  rule: string,
): Promise<Store> {
  const store = await readStore();
  if (index >= 0 && index < store.customRules.length) {
    store.customRules[index] = rule;
  }
  await writeStore(store);
  return store;
}

export async function removeCustomRule(index: number): Promise<Store> {
  const store = await readStore();
  store.customRules.splice(index, 1);
  await writeStore(store);
  return store;
}

/** Move a custom rule up (dir -1) or down (dir +1) to change its priority. */
export async function moveCustomRule(
  index: number,
  dir: -1 | 1,
): Promise<Store> {
  const store = await readStore();
  const target = index + dir;
  if (
    index >= 0 &&
    index < store.customRules.length &&
    target >= 0 &&
    target < store.customRules.length
  ) {
    const [r] = store.customRules.splice(index, 1);
    store.customRules.splice(target, 0, r);
  }
  await writeStore(store);
  return store;
}
