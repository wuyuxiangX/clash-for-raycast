import {
  Action,
  ActionPanel,
  Color,
  Icon,
  Keyboard,
  launchCommand,
  LaunchType,
  List,
  showToast,
  Toast,
} from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { useState } from "react";
import { useHealth } from "./hooks/useHealth";
import { getApi, waitForCore } from "./lib/api";
import {
  downloadGeodata,
  ensureKernel,
  getInstalledVersion,
  isGeodataInstalled,
  testConfig,
} from "./lib/binary";
import { writeConfig } from "./lib/config";
import {
  createInstallProgress,
  formatInstallProgress,
  InstallProgress,
  isVisibleInstallProgress,
  readInstallProgress,
  writeInstallProgress,
} from "./lib/install-progress";
import * as launchd from "./lib/launchd";
import { CONFIG_PATH, LOG_ERR, SUPPORT_DIR } from "./lib/paths";
import { readStore } from "./lib/store";
import { disableSystemProxy, enableSystemProxy } from "./lib/system-proxy";

async function run(title: string, fn: () => Promise<void>) {
  const toast = await showToast({ style: Toast.Style.Animated, title });
  try {
    await fn();
    toast.style = Toast.Style.Success;
    toast.title = `${title} — done`;
  } catch (error) {
    toast.style = Toast.Style.Failure;
    toast.title = `${title} — failed`;
    toast.message = error instanceof Error ? error.message : String(error);
  }
}

export default function Setup() {
  const { health, isLoading, revalidate } = useHealth();
  const { data: version, revalidate: revalidateVersion } =
    usePromise(getInstalledVersion);
  const { data: savedProgress, revalidate: revalidateProgress } =
    usePromise(readInstallProgress);
  const [liveProgress, setLiveProgress] = useState<InstallProgress | null>(
    null,
  );
  const installProgress = liveProgress ?? savedProgress;

  async function installKernel() {
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "Installing Clash core & geodata",
      message: "Checking for an existing install…",
      primaryAction: {
        title: "Open Setup",
        onAction: () =>
          launchCommand({ name: "setup", type: LaunchType.UserInitiated }),
      },
    });
    let progress = createInstallProgress("Checking for an existing install…");
    let writeQueue = Promise.resolve();
    const updateToast = (next: InstallProgress) => {
      toast.style =
        next.status === "running"
          ? Toast.Style.Animated
          : next.status === "success"
            ? Toast.Style.Success
            : Toast.Style.Failure;
      toast.title =
        next.status === "running" && next.percent !== null
          ? `${next.title} ${next.percent}%`
          : next.title;
      toast.message = next.detail;
    };
    const publishProgress = (patch: Partial<InstallProgress>) => {
      progress = { ...progress, ...patch, updatedAt: new Date().toISOString() };
      setLiveProgress(progress);
      updateToast(progress);
      const snapshot = progress;
      writeQueue = writeQueue
        .catch(() => {})
        .then(() => writeInstallProgress(snapshot));
      return writeQueue;
    };
    await publishProgress({});
    const onProgress = (label: string, percent: number | null) => {
      void publishProgress({ detail: label, percent });
    };
    try {
      // detect existing → mirror download (handled inside ensureKernel)
      await ensureKernel(onProgress);
      if (!isGeodataInstalled()) await downloadGeodata(onProgress);
      const installed = await getInstalledVersion();
      await writeQueue;
      await publishProgress({
        status: "success",
        title: installed ? `Core v${installed} installed` : "Core installed",
        detail: "Ready",
        percent: 100,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeQueue;
      await publishProgress({
        status: "failure",
        title: "Install failed",
        detail: message,
        percent: null,
        error: message,
      });
    }
    await writeQueue;
    revalidateVersion();
    revalidateProgress();
    revalidate();
  }

  async function generateConfig() {
    await run("Generate & validate config", async () => {
      const store = await readStore();
      await writeConfig(store);
      const err = await testConfig(CONFIG_PATH);
      if (err) throw new Error(`Validation failed: ${err}`);
    });
    revalidate();
  }

  async function startCore() {
    await run("Start core (launchd)", async () => {
      const store = await readStore();
      await writeConfig(store);
      await launchd.install();
      // wait until the core actually answers (it loads geodata/providers first)
      const up = await waitForCore(20000);
      if (!up) throw new Error("Core did not come up — check the error log");
    });
    revalidate();
  }

  async function stopCore() {
    await run("Stop core", () => launchd.uninstall());
    revalidate();
  }

  async function reloadConfig() {
    await run("Reload config", async () => {
      const store = await readStore();
      await writeConfig(store);
      const api = await getApi();
      await api.reload();
    });
    revalidate();
  }

  async function fullUninstall() {
    await run("Uninstall", async () => {
      await disableSystemProxy(); // restore network first to avoid breaking connectivity
      await launchd.uninstall();
    });
    revalidate();
  }

  /** Each check row gets its own primary action; the rest are shared. */
  function checkItem(
    title: string,
    ok: boolean,
    okText: string,
    failText: string,
    primary?: React.ReactNode,
  ) {
    return (
      <List.Item
        key={title}
        title={title}
        icon={
          ok
            ? { source: Icon.CheckCircle, tintColor: Color.Green }
            : { source: Icon.XMarkCircle, tintColor: Color.Red }
        }
        accessories={[{ text: ok ? okText : failText }]}
        actions={
          <ActionPanel>
            {primary}
            {commonSections()}
          </ActionPanel>
        }
      />
    );
  }

  function commonSections() {
    return (
      <>
        <ActionPanel.Section title="Bootstrap">
          <Action
            title="Download / Update Core"
            icon={Icon.Download}
            onAction={installKernel}
          />
          <Action
            title="Generate & Validate Config"
            icon={Icon.Document}
            onAction={generateConfig}
          />
          <Action
            title="Start Core (Launch at Login)"
            icon={Icon.Play}
            onAction={startCore}
          />
          <Action
            title="Open Dashboard"
            icon={Icon.AppWindowList}
            onAction={() =>
              launchCommand({
                name: "dashboard",
                type: LaunchType.UserInitiated,
              })
            }
          />
        </ActionPanel.Section>
        <ActionPanel.Section title="System Proxy">
          <Action
            title="Re-Apply System Proxy"
            icon={Icon.Globe}
            onAction={async () => {
              await run("Re-apply system proxy", enableSystemProxy);
              revalidate();
            }}
          />
          <Action
            title="Disable System Proxy"
            icon={Icon.XMarkCircle}
            onAction={async () => {
              await run("Disable system proxy", disableSystemProxy);
              revalidate();
            }}
          />
        </ActionPanel.Section>
        <ActionPanel.Section title="Maintenance">
          <Action
            title="Reload Config"
            icon={Icon.ArrowClockwise}
            onAction={reloadConfig}
          />
          <Action
            title="Re-Run Health Check"
            icon={Icon.MagnifyingGlass}
            shortcut={Keyboard.Shortcut.Common.Refresh}
            onAction={() => revalidate()}
          />
          <Action.ShowInFinder title="Open Data Directory" path={SUPPORT_DIR} />
          <Action.Open title="View Error Log" target={LOG_ERR} />
          <Action
            title="Stop Core"
            icon={Icon.Stop}
            style={Action.Style.Destructive}
            onAction={stopCore}
          />
          <Action
            title="Uninstall (Restore System Proxy)"
            icon={Icon.Trash}
            style={Action.Style.Destructive}
            onAction={fullUninstall}
          />
        </ActionPanel.Section>
      </>
    );
  }

  const systemProxyFailText = health?.apiReachable
    ? "Disabled - browser bypasses Clash"
    : "Disabled";
  const systemProxyActionTitle = health?.systemProxyOn
    ? "Disable System Proxy"
    : health?.apiReachable
      ? "Re-Apply System Proxy"
      : "Enable System Proxy";

  return (
    <List isLoading={isLoading} navigationTitle="Clash Setup">
      {isVisibleInstallProgress(installProgress) && (
        <List.Section title="Install Progress">
          <List.Item
            title={installProgress.title}
            subtitle={formatInstallProgress(installProgress)}
            icon={
              installProgress.status === "running"
                ? { source: Icon.CircleProgress, tintColor: Color.Blue }
                : installProgress.status === "success"
                  ? { source: Icon.CheckCircle, tintColor: Color.Green }
                  : { source: Icon.XMarkCircle, tintColor: Color.Red }
            }
            accessories={[
              {
                text:
                  installProgress.status === "running"
                    ? "Running"
                    : installProgress.status === "success"
                      ? "Done"
                      : "Failed",
              },
            ]}
            actions={<ActionPanel>{commonSections()}</ActionPanel>}
          />
        </List.Section>
      )}
      {health?.portConflict && (
        <List.Section title="⚠️ Port Conflict">
          <List.Item
            title="Another Clash client is running"
            subtitle="Quit Clash Verge / ClashX Meta before starting this core"
            icon={{ source: Icon.Warning, tintColor: Color.Yellow }}
            actions={<ActionPanel>{commonSections()}</ActionPanel>}
          />
        </List.Section>
      )}
      {health && (
        <List.Section title="Health Check">
          {checkItem(
            "Clash Core",
            health.binaryInstalled,
            version ? `v${version}` : "Installed",
            "Not installed → download core",
            <Action
              title="Download / Update Core"
              icon={Icon.Download}
              onAction={installKernel}
            />,
          )}
          {checkItem(
            "Subscriptions",
            health.hasSubscriptions,
            "Configured",
            "None → add a subscription",
            <Action
              title="Add Subscription"
              icon={Icon.Plus}
              shortcut={Keyboard.Shortcut.Common.New}
              onAction={() =>
                launchCommand({
                  name: "dashboard",
                  type: LaunchType.UserInitiated,
                })
              }
            />,
          )}
          {checkItem(
            "Config File",
            health.configExists,
            "Generated",
            "Missing",
            <Action
              title="Generate & Validate Config"
              icon={Icon.Document}
              onAction={generateConfig}
            />,
          )}
          {checkItem(
            "launchd Service",
            health.launchdLoaded,
            "Loaded (launch at login)",
            "Not loaded → start core",
            <Action
              title="Start Core (Launch at Login)"
              icon={Icon.Play}
              onAction={startCore}
            />,
          )}
          {checkItem(
            "Core API",
            health.apiReachable,
            "Reachable",
            "Unreachable",
            <Action
              title={
                health.apiReachable
                  ? "Reload Config"
                  : "Start Core (Launch at Login)"
              }
              icon={health.apiReachable ? Icon.ArrowClockwise : Icon.Play}
              onAction={health.apiReachable ? reloadConfig : startCore}
            />,
          )}
          {checkItem(
            "System Proxy",
            health.systemProxyOn,
            "Enabled",
            systemProxyFailText,
            <Action
              title={systemProxyActionTitle}
              icon={health.systemProxyOn ? Icon.XMarkCircle : Icon.Globe}
              onAction={async () => {
                await run(
                  health.systemProxyOn
                    ? "Disable system proxy"
                    : "Re-apply system proxy",
                  health.systemProxyOn ? disableSystemProxy : enableSystemProxy,
                );
                revalidate();
              }}
            />,
          )}
        </List.Section>
      )}
    </List>
  );
}
