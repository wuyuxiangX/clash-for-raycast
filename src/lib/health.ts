import { existsSync } from "node:fs";
import { CoreApi } from "./api";
import { isGeodataInstalled, isInstalled } from "./binary";
import { isLoaded } from "./launchd";
import { CONFIG_PATH } from "./paths";
import { getRuntime, readStore } from "./store";
import { migrateLegacySupportData } from "./support-migration";
import { isSystemProxyEnabled } from "./system-proxy";
import { HealthState, SetupStage } from "./types";

/**
 * Distinguish "our core is reachable" from "another Clash (Verge/ClashX) owns the port":
 * a 401 means something is listening but rejects our secret.
 */
async function probeController(
  port: number,
  api: CoreApi,
): Promise<{ reachable: boolean; conflict: boolean }> {
  if (await api.ping()) return { reachable: true, conflict: false };
  try {
    const res = await fetch(`http://127.0.0.1:${port}/version`);
    // Anything answering here while our secret fails is a foreign controller
    return { reachable: false, conflict: res.status === 401 || res.ok };
  } catch {
    return { reachable: false, conflict: false };
  }
}

export async function checkHealth(): Promise<HealthState> {
  await migrateLegacySupportData();
  const [store, runtime] = await Promise.all([readStore(), getRuntime()]);
  const api = new CoreApi(runtime);

  const [binaryInstalled, configExists, launchdLoaded, probe, systemProxyOn] =
    await Promise.all([
      Promise.resolve(isInstalled() && isGeodataInstalled()),
      Promise.resolve(existsSync(CONFIG_PATH)),
      isLoaded(),
      probeController(runtime.controllerPort, api),
      isSystemProxyEnabled(runtime.mixedPort).catch(() => false),
    ]);

  const hasSubscriptions = store.subscriptions.some((s) => s.enabled);

  let stage: SetupStage;
  if (!binaryInstalled) stage = "need-binary";
  else if (!hasSubscriptions) stage = "need-subscription";
  else if (!launchdLoaded || !probe.reachable) stage = "need-start";
  else stage = "ready";

  return {
    binaryInstalled,
    hasSubscriptions,
    configExists,
    launchdLoaded,
    apiReachable: probe.reachable,
    systemProxyOn,
    portConflict: probe.conflict,
    stage,
  };
}
