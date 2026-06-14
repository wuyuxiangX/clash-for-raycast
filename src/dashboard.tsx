import {
  Action,
  ActionPanel,
  Alert,
  Color,
  confirmAlert,
  Form,
  Icon,
  Keyboard,
  launchCommand,
  LaunchType,
  List,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { useCachedPromise, usePromise } from "@raycast/utils";
import { useEffect, useRef, useState } from "react";
import { SubscriptionForm } from "./components/subscription-form";
import { getApi, waitForCore } from "./lib/api";
import { applyStore, ApplyStoreResult } from "./lib/apply-store";
import { providerKey, TOP_GROUP } from "./lib/config";
import { checkHealth } from "./lib/health";
import { getPrefs } from "./lib/preferences";
import * as launchd from "./lib/launchd";
import { LOG_ERR } from "./lib/paths";
import {
  makeCustomGroupDefault,
  readStore,
  removeCustomGroup,
  removeSubscription,
  saveCustomGroup,
  updateSubscription,
} from "./lib/store";
import { disableSystemProxy, enableSystemProxy } from "./lib/system-proxy";
import {
  CustomGroup,
  ProviderInfo,
  ProxyInfo,
  Subscription,
} from "./lib/types";

const GROUP_TYPES = new Set(["Selector", "URLTest", "Fallback", "LoadBalance"]);

/** User-facing label instead of the core's internal group type. */
function strategyLabel(group: ProxyInfo, custom?: CustomGroup): string {
  if (custom) {
    return custom.strategy === "select" ? "Manual Select" : "Always Fastest";
  }
  switch (group.type) {
    case "URLTest":
      return "Fastest";
    case "Fallback":
      return "Priority";
    case "Selector":
      return "Manual";
    case "LoadBalance":
      return "Balance";
    default:
      return group.type;
  }
}
const TEST_LATENCY_SHORTCUT: Keyboard.Shortcut = {
  modifiers: ["cmd"],
  key: "t",
};
const NEW_GROUP_SHORTCUT: Keyboard.Shortcut = {
  modifiers: ["cmd", "shift"],
  key: "n",
};
const CUSTOM_GROUP_STRATEGY_ACTIONS: Array<{
  strategy: "select" | "url-test";
  title: string;
  icon: Icon;
  shortcut: Keyboard.Shortcut;
}> = [
  {
    strategy: "select",
    title: "Switch to Manual Select",
    icon: Icon.Checkmark,
    shortcut: { modifiers: ["cmd"], key: "1" },
  },
  {
    strategy: "url-test",
    title: "Switch to Always Fastest",
    icon: Icon.Gauge,
    shortcut: { modifiers: ["cmd"], key: "2" },
  },
];
const ALL_FILTER = "all";

type ProxyGroupFilter = "all" | "in-use" | "builtin" | "custom";
type NodeSection = {
  id: string;
  title: string;
  nodes: ProxyInfo[];
  selectable: boolean;
};

type ToastHandle = Awaited<ReturnType<typeof showToast>>;

function updateApplyStoreToast(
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

async function withToast(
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

function CustomGroupStrategyActions({
  custom,
  onDone,
}: {
  custom: CustomGroup;
  onDone: (strategy: "select" | "url-test") => void;
}) {
  async function useStrategy(strategy: "select" | "url-test") {
    const option = CUSTOM_GROUP_STRATEGY_ACTIONS.find(
      (item) => item.strategy === strategy,
    );
    const title = option?.title.replace(/^Switch to /, "") ?? "Strategy";
    const saved = await withToast(`Strategy → ${title}`, async (toast) => {
      const store = await saveCustomGroup({
        ...custom,
        strategy,
        preferredSubscriptionId: undefined,
      });
      updateApplyStoreToast(
        toast,
        await applyStore(store),
        `Strategy → ${title}`,
      );
    });
    if (saved) onDone(strategy);
  }

  return (
    <ActionPanel.Section title="Custom Group Strategy">
      {CUSTOM_GROUP_STRATEGY_ACTIONS.filter(
        (option) => option.strategy !== custom.strategy,
      ).map((option) => (
        <Action
          key={option.strategy}
          title={option.title}
          icon={option.icon}
          shortcut={option.shortcut}
          onAction={() => useStrategy(option.strategy)}
        />
      ))}
    </ActionPanel.Section>
  );
}

function latencyAccessory(delay: number | undefined): List.Item.Accessory {
  if (delay === undefined) return { text: "—" };
  if (delay === 0)
    return { tag: { value: "Timeout", color: Color.SecondaryText } };
  const color =
    delay < 100 ? Color.Green : delay < 300 ? Color.Yellow : Color.Red;
  return { tag: { value: `${delay} ms`, color } };
}

function lastDelay(node: ProxyInfo | undefined): number | undefined {
  const last = node?.history?.[node.history.length - 1];
  return last?.delay;
}

function sortableDelay(delay: number | undefined): number {
  return delay === undefined || delay === 0 ? Infinity : delay;
}

/** Second-level page: pick a node inside one proxy group. */
function GroupSelect({
  group,
  custom,
  onChanged,
}: {
  group: string;
  custom?: CustomGroup;
  onChanged: () => void;
}) {
  const [currentStrategy, setCurrentStrategy] = useState<"select" | "url-test">(
    custom?.strategy === "select" ? "select" : "url-test",
  );
  const [delayCache, setDelayCache] = useState<Map<string, number>>(
    () => new Map(),
  );
  const [nodeFilter, setNodeFilter] = useState(ALL_FILTER);
  useEffect(() => {
    if (custom) {
      setCurrentStrategy(custom.strategy === "select" ? "select" : "url-test");
    }
  }, [custom]);
  const { data, isLoading, revalidate } = useCachedPromise(
    async (groupName: string) => {
      const api = await getApi();
      const [proxies, providers, store] = await Promise.all([
        api.proxies(),
        api.providers().catch(() => ({})),
        readStore().catch(() => undefined),
      ]);
      const g = proxies[groupName];
      const sourceByNode = new Map<string, { id: string; title: string }>();
      for (const sub of store?.subscriptions ?? []) {
        const provider = providers[providerKey(sub)];
        for (const node of provider?.proxies ?? []) {
          if (!sourceByNode.has(node.name)) {
            sourceByNode.set(node.name, {
              id: `source:${sub.id}`,
              title: sub.name,
            });
          }
        }
      }
      // Expand one level: a member that is itself a group (the hidden
      // per-provider subgroups of a "Prefer a Provider" group) becomes its
      // own section of real nodes, so the user always sees actual nodes.
      const directSections = new Map<string, NodeSection>();
      const expandedSections: NodeSection[] = [];
      const unknownSource = { id: "source:unknown", title: "Other" };
      for (const name of g?.all ?? []) {
        const member = proxies[name];
        if (!member) continue;
        if (member.all?.length) {
          expandedSections.push({
            id: `group:${name}`,
            title: name,
            nodes: member.all.map((n) => proxies[n]).filter(Boolean),
            selectable: false,
          });
        } else {
          const source = sourceByNode.get(member.name) ?? unknownSource;
          if (!directSections.has(source.id)) {
            directSections.set(source.id, {
              ...source,
              nodes: [],
              selectable: true,
            });
          }
          directSections.get(source.id)?.nodes.push(member);
        }
      }
      const sections = [...directSections.values(), ...expandedSections];
      const exit = resolveChain(proxies, groupName).at(-1);
      return { type: g?.type, now: g?.now, exit, sections };
    },
    [group],
  );
  useEffect(() => {
    if (!data) return;
    setDelayCache((prev) => {
      let next: Map<string, number> | undefined;
      for (const section of data.sections) {
        for (const node of section.nodes) {
          const delay = lastDelay(node);
          if (delay === undefined || prev.get(node.name) === delay) continue;
          next ??= new Map(prev);
          next.set(node.name, delay);
        }
      }
      return next ?? prev;
    });
  }, [data]);

  // A manual pick is only valid (and only sticks) when the node is a *direct*
  // member of a Selector group. Expanded subgroup nodes can't be selected on
  // this group.
  const manual = custom
    ? currentStrategy === "select"
    : data?.type === "Selector";
  const visibleSections =
    data?.sections.filter(
      (section) => nodeFilter === ALL_FILTER || section.id === nodeFilter,
    ) ?? [];

  function effectiveDelay(node: ProxyInfo): number | undefined {
    return lastDelay(node) ?? delayCache.get(node.name);
  }

  async function select(name: string) {
    await withToast(`Switched to ${name}`, async () => {
      const api = await getApi();
      await api.select(group, name);
    });
    await revalidate();
    onChanged();
  }

  async function testLatency() {
    await withToast(`Testing latency of ${group}`, async () => {
      const api = await getApi();
      await api.groupDelay(group);
    });
    revalidate();
  }

  return (
    <List
      isLoading={isLoading}
      navigationTitle={group}
      searchBarPlaceholder="Search nodes…"
      searchBarAccessory={
        data?.sections.length ? (
          <List.Dropdown
            tooltip="Filter Nodes"
            value={nodeFilter}
            onChange={setNodeFilter}
          >
            <List.Dropdown.Item title="All Sources" value={ALL_FILTER} />
            {data.sections.map((section) => (
              <List.Dropdown.Item
                key={section.id}
                title={section.title}
                value={section.id}
              />
            ))}
          </List.Dropdown>
        ) : null
      }
    >
      {custom && (
        <List.Section title="Mode">
          <List.Item
            title={
              currentStrategy === "select" ? "Manual Select" : "Always Fastest"
            }
            icon={currentStrategy === "select" ? Icon.Checkmark : Icon.Gauge}
            accessories={[
              {
                tag:
                  currentStrategy === "select"
                    ? { value: "Manual", color: Color.Blue }
                    : { value: "Fastest", color: Color.Green },
              },
            ]}
            actions={
              <ActionPanel>
                <CustomGroupStrategyActions
                  custom={{ ...custom, strategy: currentStrategy }}
                  onDone={(strategy) => {
                    setCurrentStrategy(strategy);
                    onChanged();
                  }}
                />
                <Action
                  title="Refresh"
                  icon={Icon.ArrowClockwise}
                  shortcut={Keyboard.Shortcut.Common.Refresh}
                  onAction={() => revalidate()}
                />
              </ActionPanel>
            }
          />
        </List.Section>
      )}
      {visibleSections.map((section) => {
        const canSelect = manual && section.selectable;
        return (
          <List.Section key={section.title} title={section.title}>
            {[...section.nodes]
              .sort(
                (a, b) =>
                  sortableDelay(effectiveDelay(a)) -
                  sortableDelay(effectiveDelay(b)),
              )
              .map((node) => {
                const current = manual
                  ? data.now === node.name
                  : data.exit === node.name;
                return (
                  <List.Item
                    key={`${section.title}/${node.name}`}
                    title={node.name}
                    subtitle={node.type}
                    icon={
                      current
                        ? { source: Icon.CheckCircle, tintColor: Color.Green }
                        : Icon.Circle
                    }
                    accessories={[latencyAccessory(effectiveDelay(node))]}
                    actions={
                      <ActionPanel>
                        {canSelect && (
                          <Action
                            title="Select Node"
                            icon={Icon.Checkmark}
                            onAction={() => select(node.name)}
                          />
                        )}
                        <Action
                          title="Test Latency"
                          icon={Icon.Gauge}
                          shortcut={TEST_LATENCY_SHORTCUT}
                          onAction={testLatency}
                        />
                        <Action
                          title="Refresh"
                          icon={Icon.ArrowClockwise}
                          shortcut={Keyboard.Shortcut.Common.Refresh}
                          onAction={() => revalidate()}
                        />
                      </ActionPanel>
                    }
                  />
                );
              })}
          </List.Section>
        );
      })}
      {data && visibleSections.length === 0 && (
        <List.EmptyView
          title="No nodes"
          description="No nodes match the filter"
        />
      )}
    </List>
  );
}

/**
 * Switch which group PROXY routes through (Route picker). PROXY's members are
 * groups, not nodes — selecting one steers all traffic to that strategy.
 */
function RouteSwitcher({ onChanged }: { onChanged: () => void }) {
  const { pop } = useNavigation();
  const { data, isLoading } = useCachedPromise(async () => {
    const api = await getApi();
    const proxies = await api.proxies();
    const g = proxies[TOP_GROUP];
    const members = (g?.all ?? []).map((name) => ({
      name,
      exit: resolveChain(proxies, name).at(-1) ?? name,
    }));
    return { now: g?.now, members };
  });

  async function use(name: string) {
    await withToast(`Route → ${name}`, async () => {
      const api = await getApi();
      await api.select(TOP_GROUP, name);
    });
    onChanged();
    pop();
  }

  return (
    <List isLoading={isLoading} navigationTitle="Switch Route">
      {data?.members.map((m) => (
        <List.Item
          key={m.name}
          title={m.name}
          subtitle={m.exit !== m.name ? m.exit : undefined}
          icon={
            data.now === m.name
              ? { source: Icon.CheckCircle, tintColor: Color.Green }
              : Icon.Circle
          }
          actions={
            <ActionPanel>
              <Action
                title="Use This Route"
                icon={Icon.Checkmark}
                onAction={() => use(m.name)}
              />
              <Action.Push
                title="View Nodes"
                icon={Icon.List}
                target={<GroupSelect group={m.name} onChanged={onChanged} />}
              />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}

/** Final step of group creation: name the picked nodes. */
function GroupMetaForm({
  existing,
  nodes,
  onDone,
}: {
  existing?: CustomGroup;
  nodes: string[];
  onDone: () => void;
}) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle={existing ? "Edit Custom Group" : "New Custom Group"}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={existing ? "Save Group" : "Create Group"}
            onSubmit={async (values: { name: string }) => {
              const name = values.name.trim();
              if (!name) {
                await showToast({
                  style: Toast.Style.Failure,
                  title: "Name is required",
                });
                return;
              }
              const saved = await withToast(
                existing ? "Saving group" : `Creating ${name}`,
                async (toast) => {
                  const store = await saveCustomGroup({
                    id: existing?.id,
                    name,
                    nodes,
                    strategy: existing?.strategy ?? "url-test",
                    preferredSubscriptionId:
                      existing?.strategy === "provider"
                        ? existing.preferredSubscriptionId
                        : undefined,
                  });
                  updateApplyStoreToast(
                    toast,
                    await applyStore(store),
                    existing ? "Group saved" : `Created ${name}`,
                  );
                },
              );
              if (!saved) return;
              pop(); // meta form
              pop(); // node picker
              onDone();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.TextField
        id="name"
        title="Name"
        placeholder="e.g. Singapore"
        defaultValue={existing?.name}
      />
    </Form>
  );
}

/**
 * Create / edit a custom group by picking nodes from a list — Enter toggles,
 * pick order defines fallback priority. Search narrows; bulk actions can pick
 * or unpick the current matches.
 */
function CustomGroupPicker({
  existing,
  onDone,
}: {
  existing?: CustomGroup;
  onDone: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(existing?.nodes ?? []);
  const [search, setSearch] = useState("");
  const { data, isLoading } = usePromise(async () => {
    const store = await readStore();
    const bySub: { sub: string; nodes: string[] }[] = [];
    try {
      const api = await getApi();
      const providers = await api.providers();
      for (const sub of store.subscriptions.filter((s) => s.enabled)) {
        const p = providers[providerKey(sub)];
        if (p)
          bySub.push({ sub: sub.name, nodes: p.proxies.map((n) => n.name) });
      }
    } catch {
      // core down — empty picker
    }
    return bySub;
  });

  const needle = search.toLowerCase();
  // Picked nodes live in their own top section; below shows unpicked candidates.
  const sections = (data ?? [])
    .map(({ sub, nodes }) => ({
      sub,
      nodes: nodes
        .filter((n) => !picked.includes(n))
        .filter((n) => (needle ? n.toLowerCase().includes(needle) : true)),
    }))
    .filter(({ nodes }) => nodes.length > 0);
  const shown = sections.flatMap((s) => s.nodes);

  function toggle(name: string) {
    setPicked((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name],
    );
  }

  function pickerActions(node?: string) {
    return (
      <ActionPanel>
        {node && (
          <Action
            title={picked.includes(node) ? "Unpick Node" : "Pick Node"}
            icon={picked.includes(node) ? Icon.Circle : Icon.CheckCircle}
            onAction={() => toggle(node)}
          />
        )}
        <Action.Push
          title="Continue"
          icon={Icon.ArrowRight}
          shortcut={{ modifiers: ["cmd"], key: "return" }}
          target={
            <GroupMetaForm existing={existing} nodes={picked} onDone={onDone} />
          }
        />
        <Action
          title="Pick All Shown"
          icon={Icon.CheckCircle}
          shortcut={{ modifiers: ["cmd"], key: "a" }}
          onAction={() =>
            setPicked((prev) => [
              ...prev,
              ...shown.filter((n) => !prev.includes(n)),
            ])
          }
        />
        <Action
          title="Unpick All"
          icon={Icon.XMarkCircle}
          shortcut={{ modifiers: ["cmd", "shift"], key: "a" }}
          onAction={() => setPicked([])}
        />
      </ActionPanel>
    );
  }

  // The picked summary at the top reflects search too, so it stays usable
  // while filtering; clearing the search shows the full picked list.
  const pickedShown = needle
    ? picked.filter((n) => n.toLowerCase().includes(needle))
    : picked;

  return (
    <List
      isLoading={isLoading}
      navigationTitle={existing ? `Edit ${existing.name}` : "Pick Nodes"}
      searchBarPlaceholder="Search nodes…"
      onSearchTextChange={setSearch}
      filtering={false}
    >
      {pickedShown.length > 0 && (
        <List.Section title="Picked">
          {pickedShown.map((name) => (
            <List.Item
              key={`picked-${name}`}
              title={name}
              icon={{ source: Icon.CheckCircle, tintColor: Color.Green }}
              accessories={[{ tag: `#${picked.indexOf(name) + 1}` }]}
              actions={pickerActions(name)}
            />
          ))}
        </List.Section>
      )}
      {sections.map(({ sub, nodes }) => (
        <List.Section key={sub} title={sub}>
          {nodes.map((name) => (
            <List.Item
              key={name}
              title={name}
              icon={Icon.Circle}
              actions={pickerActions(name)}
            />
          ))}
        </List.Section>
      ))}
      <List.EmptyView
        title="No nodes"
        description="Core not running or no subscription nodes match the search"
        actions={pickerActions()}
      />
    </List>
  );
}

/** Follow a group's `now` chain; returns the names below it (route → exit node). */
function resolveChain(
  proxies: Record<string, ProxyInfo>,
  name: string,
): string[] {
  const chain: string[] = [];
  let cur = proxies[name];
  const seen = new Set<string>();
  while (cur?.now && !seen.has(cur.name)) {
    seen.add(cur.name);
    cur = proxies[cur.now];
    if (cur) chain.push(cur.name);
  }
  return chain;
}

export default function Dashboard() {
  const { data, isLoading, revalidate } = useCachedPromise(async () => {
    const [health, store] = await Promise.all([checkHealth(), readStore()]);
    let groups: ProxyInfo[] = [];
    let providers: Record<string, ProviderInfo> = {};
    let leaf: Record<string, string> = {};
    let route: string[] = [];
    let mode = "-";
    let version = "";
    if (health.apiReachable) {
      try {
        const api = await getApi();
        const [proxies, prov, cfg, ver] = await Promise.all([
          api.proxies(),
          api.providers(),
          api.configs(),
          api.version(),
        ]);
        groups = Object.values(proxies).filter(
          (p) => GROUP_TYPES.has(p.type) && p.name !== "GLOBAL" && !p.hidden,
        );
        leaf = Object.fromEntries(
          groups.map((g) => [
            g.name,
            resolveChain(proxies, g.name).at(-1) ?? g.name,
          ]),
        );
        route = resolveChain(proxies, TOP_GROUP);
        providers = prov;
        mode = cfg.mode;
        version = ver.version;
      } catch {
        // degraded view
      }
    }
    return {
      health,
      store,
      prefs: getPrefs(),
      groups,
      providers,
      leaf,
      route,
      mode,
      version,
    };
  });

  const ready = data?.health.stage === "ready" && data?.health.apiReachable;
  const [restarting, setRestarting] = useState(false);
  const [groupFilter, setGroupFilter] = useState<ProxyGroupFilter>("all");

  // Self-heal: when the service is loaded but not answering yet (slow cold
  // start after a restart), keep re-checking until it comes up, so the view
  // recovers on its own instead of getting stuck on an empty state.
  const healAttempts = useRef(0);
  useEffect(() => {
    if (!data) return;
    const starting = data.health.launchdLoaded && !data.health.apiReachable;
    if (!starting || restarting) {
      healAttempts.current = 0;
      return;
    }
    if (healAttempts.current >= 10) return; // ~20s ceiling, then give up
    healAttempts.current += 1;
    const t = setTimeout(() => revalidate(), 2000);
    return () => clearTimeout(t);
  }, [data, restarting, revalidate]);

  async function toggleSystemProxy() {
    const on = data?.health.systemProxyOn;
    await withToast(
      on ? "System proxy disabled" : "System proxy enabled",
      () => (on ? disableSystemProxy() : enableSystemProxy()),
    );
    revalidate();
  }

  async function setMode(mode: "rule" | "global" | "direct") {
    await withToast(`Outbound mode → ${mode}`, async () => {
      const api = await getApi();
      await api.setMode(mode);
    });
    revalidate();
  }

  const systemProxySubtitle = data?.health.systemProxyOn
    ? `Browser traffic uses 127.0.0.1:${data.prefs.mixedPort}`
    : data?.health.apiReachable
      ? "Browser traffic bypasses Clash"
      : "Core is not ready";
  const systemProxyActionTitle = data?.health.systemProxyOn
    ? "Disable System Proxy"
    : data?.health.apiReachable
      ? "Re-Apply System Proxy"
      : "Enable System Proxy";

  async function regenerateConfig() {
    await withToast("Regenerating config", async (toast) => {
      updateApplyStoreToast(
        toast,
        await applyStore(await readStore()),
        "Config regenerated & reloaded",
      );
    });
    revalidate();
  }

  async function restartCore() {
    setRestarting(true);
    await withToast("Core restarted", async () => {
      await launchd.restart();
      // The core reloads geodata/providers before it listens; give it room.
      const up = await waitForCore(25000);
      if (!up)
        throw new Error(
          "Core did not come up within 25s — check the error log",
        );
    });
    await revalidate();
    setRestarting(false);
  }

  async function updateProvider(sub: Subscription) {
    await withToast(`Updating ${sub.name}`, async () => {
      const api = await getApi();
      await api.updateProvider(providerKey(sub));
    });
    revalidate();
  }

  /**
   * Route all traffic through this group and keep it as the default: a custom
   * group is moved to the front (so it stays default on a fresh start), then
   * selected on PROXY (persisted via store-selected).
   */
  async function setDefaultRoute(group: ProxyInfo, custom?: CustomGroup) {
    await withToast(`Default route → ${group.name}`, async (toast) => {
      if (custom) {
        const result = await applyStore(
          await makeCustomGroupDefault(custom.id),
        );
        if (result.reload === "deferred") {
          toast.title = "Default route saved";
          toast.message = "Core is not running; changes load on next start.";
          return;
        }
      }
      const api = await getApi();
      await api.select(TOP_GROUP, group.name);
      toast.title = `Default route → ${group.name}`;
    });
    revalidate();
  }

  function maintenanceSection() {
    return (
      <ActionPanel.Section title="Maintenance">
        <Action
          title="Regenerate & Reload Config"
          icon={Icon.ArrowClockwise}
          shortcut={{ modifiers: ["cmd", "shift"], key: "r" }}
          onAction={regenerateConfig}
        />
        <Action title="Restart Core" icon={Icon.Power} onAction={restartCore} />
        <Action
          title="Open Setup"
          icon={Icon.Gear}
          shortcut={{ modifiers: ["cmd", "shift"], key: "s" }}
          onAction={() =>
            launchCommand({ name: "setup", type: LaunchType.UserInitiated })
          }
        />
        <Action
          title="Refresh"
          icon={Icon.MagnifyingGlass}
          shortcut={Keyboard.Shortcut.Common.Refresh}
          onAction={() => revalidate()}
        />
      </ActionPanel.Section>
    );
  }

  function newSubscriptionAction() {
    return (
      <Action.Push
        title="Add Subscription"
        icon={Icon.Plus}
        shortcut={Keyboard.Shortcut.Common.New}
        target={<SubscriptionForm onDone={revalidate} />}
      />
    );
  }

  if (restarting) {
    return (
      <List isLoading navigationTitle="Clash Dashboard">
        <List.EmptyView
          icon={Icon.CircleProgress}
          title="Restarting core…"
          description="Reloading config, geodata and subscriptions."
        />
      </List>
    );
  }

  if (data && !ready) {
    const h = data.health;
    const starting = h.launchdLoaded && !h.apiReachable;
    const { title, description } = h.portConflict
      ? {
          title: "Another Clash client owns the controller port",
          description: "Quit Clash Verge / ClashX Meta, then refresh.",
        }
      : !h.binaryInstalled
        ? {
            title: "Core not installed",
            description: "Run Setup to download and install the Clash core.",
          }
        : starting
          ? {
              title: "Core is starting or not responding",
              description:
                "Waiting for the core to come up — this recovers automatically. Check the error log if it persists.",
            }
          : {
              title: "Core is not started",
              description: "Start the core from Setup, or restart it below.",
            };
    return (
      <List navigationTitle="Clash Dashboard">
        <List.EmptyView
          icon={starting ? Icon.CircleProgress : Icon.Warning}
          title={title}
          description={description}
          actions={
            <ActionPanel>
              <Action
                title="Refresh"
                icon={Icon.ArrowClockwise}
                shortcut={Keyboard.Shortcut.Common.Refresh}
                onAction={() => revalidate()}
              />
              {newSubscriptionAction()}
              <Action
                title="Restart Core"
                icon={Icon.Power}
                onAction={restartCore}
              />
              <Action.Open
                title="View Error Log"
                icon={Icon.Document}
                target={LOG_ERR}
              />
              <Action
                title="Open Setup"
                icon={Icon.Gear}
                onAction={() =>
                  launchCommand({
                    name: "setup",
                    type: LaunchType.UserInitiated,
                  })
                }
              />
            </ActionPanel>
          }
        />
      </List>
    );
  }

  const proxyGroups = (data?.groups ?? [])
    .filter((group) => group.name !== TOP_GROUP)
    .filter((group) => {
      const custom = data?.store.customGroups.find(
        (g) => g.name === group.name,
      );
      const inUse = data?.route[0] === group.name;
      switch (groupFilter) {
        case "in-use":
          return inUse;
        case "builtin":
          return !custom;
        case "custom":
          return Boolean(custom);
        default:
          return true;
      }
    });

  return (
    <List
      isLoading={isLoading}
      navigationTitle="Clash Dashboard"
      searchBarPlaceholder="Search groups and subscriptions…"
      searchBarAccessory={
        <List.Dropdown
          tooltip="Filter Proxy Groups"
          value={groupFilter}
          onChange={(value) => setGroupFilter(value as ProxyGroupFilter)}
        >
          <List.Dropdown.Item title="All Groups" value="all" />
          <List.Dropdown.Item title="In Use" value="in-use" />
          <List.Dropdown.Item title="Built-in" value="builtin" />
          <List.Dropdown.Item title="Custom" value="custom" />
        </List.Dropdown>
      }
    >
      <List.Section title="Status">
        <List.Item
          title="System Proxy"
          subtitle={systemProxySubtitle}
          icon={
            data?.health.systemProxyOn
              ? { source: Icon.CheckCircle, tintColor: Color.Green }
              : { source: Icon.Circle, tintColor: Color.SecondaryText }
          }
          accessories={[
            {
              tag: data?.health.systemProxyOn
                ? { value: "On", color: Color.Green }
                : "Off",
            },
          ]}
          actions={
            <ActionPanel>
              <Action
                title={systemProxyActionTitle}
                icon={Icon.Globe}
                onAction={toggleSystemProxy}
              />
              {maintenanceSection()}
            </ActionPanel>
          }
        />
        <List.Item
          title="Route"
          icon={{ source: Icon.Compass, tintColor: Color.Blue }}
          subtitle={data?.route.join(" → ") || "-"}
          accessories={[
            data?.route[0]
              ? { tag: { value: data.route[0], color: Color.Blue } }
              : { text: "-" },
          ]}
          actions={
            <ActionPanel>
              <Action.Push
                title="Switch Route"
                icon={Icon.Switch}
                target={<RouteSwitcher onChanged={revalidate} />}
              />
              {maintenanceSection()}
            </ActionPanel>
          }
        />
        <List.Item
          title="Core"
          icon={{ source: Icon.Bolt, tintColor: Color.Green }}
          subtitle={data?.version ? `v${data.version}` : undefined}
          accessories={[
            { text: `mixed :${data?.prefs.mixedPort}` },
            { tag: { value: "Running", color: Color.Green } },
          ]}
          actions={
            <ActionPanel>
              <Action
                title="Restart Core"
                icon={Icon.Power}
                onAction={restartCore}
              />
              {maintenanceSection()}
            </ActionPanel>
          }
        />
        <List.Item
          title="Outbound Mode"
          icon={Icon.Filter}
          accessories={[
            { tag: { value: data?.mode ?? "-", color: Color.Blue } },
          ]}
          actions={
            <ActionPanel>
              <ActionPanel.Section title="Outbound Mode">
                <Action
                  title="Rule"
                  icon={
                    data?.mode === "rule"
                      ? { source: Icon.CheckCircle, tintColor: Color.Green }
                      : Icon.BulletPoints
                  }
                  onAction={() => setMode("rule")}
                />
                <Action
                  title="Global"
                  icon={
                    data?.mode === "global"
                      ? { source: Icon.CheckCircle, tintColor: Color.Green }
                      : Icon.Globe
                  }
                  onAction={() => setMode("global")}
                />
                <Action
                  title="Direct"
                  icon={
                    data?.mode === "direct"
                      ? { source: Icon.CheckCircle, tintColor: Color.Green }
                      : Icon.ArrowRight
                  }
                  onAction={() => setMode("direct")}
                />
              </ActionPanel.Section>
              {maintenanceSection()}
            </ActionPanel>
          }
        />
      </List.Section>

      <List.Section title="Proxy Groups">
        {proxyGroups.map((group) => {
          const custom = data.store.customGroups.find(
            (g) => g.name === group.name,
          );
          const exit = data.leaf[group.name];
          const inUse = data.route[0] === group.name;
          const accessories: List.Item.Accessory[] = [];
          if (inUse)
            accessories.push({
              tag: { value: "In Use", color: Color.Green },
            });
          accessories.push({ tag: strategyLabel(group, custom) });
          return (
            <List.Item
              key={group.name}
              title={group.name}
              subtitle={
                exit && exit !== group.now
                  ? `${group.now} → ${exit}`
                  : group.now
              }
              icon={custom ? Icon.Star : Icon.Layers}
              accessories={accessories}
              actions={
                <ActionPanel>
                  <Action.Push
                    title="Open Group (View Nodes)"
                    icon={Icon.List}
                    target={
                      <GroupSelect
                        group={group.name}
                        custom={custom}
                        onChanged={revalidate}
                      />
                    }
                  />
                  {!inUse && (
                    <Action
                      title="Set as Default Route"
                      icon={Icon.Compass}
                      shortcut={{ modifiers: ["cmd"], key: "d" }}
                      onAction={() => setDefaultRoute(group, custom)}
                    />
                  )}
                  <Action
                    title="Test Latency"
                    icon={Icon.Gauge}
                    shortcut={TEST_LATENCY_SHORTCUT}
                    onAction={async () => {
                      await withToast(
                        `Testing latency of ${group.name}`,
                        async () => {
                          const api = await getApi();
                          await api.groupDelay(group.name);
                        },
                      );
                      revalidate();
                    }}
                  />
                  {custom && (
                    <Action.Push
                      title="Edit Custom Group"
                      icon={Icon.Pencil}
                      shortcut={Keyboard.Shortcut.Common.Edit}
                      target={
                        <CustomGroupPicker
                          existing={custom}
                          onDone={revalidate}
                        />
                      }
                    />
                  )}
                  <ActionPanel.Section title="Custom Groups">
                    <Action.Push
                      title="New Custom Group"
                      icon={Icon.Plus}
                      shortcut={NEW_GROUP_SHORTCUT}
                      target={<CustomGroupPicker onDone={revalidate} />}
                    />
                    {custom && (
                      <Action
                        title="Remove Custom Group"
                        icon={Icon.Trash}
                        style={Action.Style.Destructive}
                        shortcut={Keyboard.Shortcut.Common.Remove}
                        onAction={async () => {
                          if (
                            await confirmAlert({
                              title: `Remove custom group “${custom.name}”?`,
                              primaryAction: {
                                title: "Remove",
                                style: Alert.ActionStyle.Destructive,
                              },
                            })
                          ) {
                            await withToast(
                              `Removing ${custom.name}`,
                              async (toast) => {
                                const store = await removeCustomGroup(
                                  custom.id,
                                );
                                updateApplyStoreToast(
                                  toast,
                                  await applyStore(store),
                                  `Removed ${custom.name}`,
                                );
                              },
                            );
                            revalidate();
                          }
                        }}
                      />
                    )}
                  </ActionPanel.Section>
                  {maintenanceSection()}
                </ActionPanel>
              }
            />
          );
        })}
      </List.Section>

      <List.Section title="Subscriptions">
        {data?.store.subscriptions.map((sub) => {
          const provider = data.providers[providerKey(sub)];
          const accessories: List.Item.Accessory[] = [];
          if (!sub.enabled) accessories.push({ tag: "Disabled" });
          if (provider)
            accessories.push(
              provider.proxies.length === 0
                ? { tag: { value: "0 nodes", color: Color.Red } }
                : { text: `${provider.proxies.length} nodes` },
            );
          else if (sub.enabled)
            accessories.push({
              tag: { value: "Not loaded", color: Color.SecondaryText },
            });
          if (provider?.updatedAt)
            accessories.push({
              date: new Date(provider.updatedAt),
              tooltip: "Last updated",
            });
          return (
            <List.Item
              key={sub.id}
              title={sub.name}
              subtitle={sub.url.replace(/^(https?:\/\/[^/]+).*/, "$1/…")}
              icon={sub.enabled ? Icon.Link : Icon.MinusCircle}
              accessories={accessories}
              actions={
                <ActionPanel>
                  <Action
                    title="Update Subscription"
                    icon={Icon.ArrowClockwise}
                    shortcut={Keyboard.Shortcut.Common.Refresh}
                    onAction={() => updateProvider(sub)}
                  />
                  {newSubscriptionAction()}
                  <Action.Push
                    title="Edit Subscription"
                    icon={Icon.Pencil}
                    shortcut={Keyboard.Shortcut.Common.Edit}
                    target={
                      <SubscriptionForm existing={sub} onDone={revalidate} />
                    }
                  />
                  <Action
                    title={sub.enabled ? "Disable" : "Enable"}
                    icon={sub.enabled ? Icon.EyeDisabled : Icon.Eye}
                    onAction={async () => {
                      await withToast(
                        sub.enabled
                          ? `Disabling ${sub.name}`
                          : `Enabling ${sub.name}`,
                        async (toast) => {
                          const store = await updateSubscription(sub.id, {
                            enabled: !sub.enabled,
                          });
                          updateApplyStoreToast(
                            toast,
                            await applyStore(store),
                            sub.enabled
                              ? `Disabled ${sub.name}`
                              : `Enabled ${sub.name}`,
                          );
                        },
                      );
                      revalidate();
                    }}
                  />
                  <Action
                    title="Remove Subscription"
                    icon={Icon.Trash}
                    style={Action.Style.Destructive}
                    shortcut={Keyboard.Shortcut.Common.Remove}
                    onAction={async () => {
                      if (
                        await confirmAlert({
                          title: `Remove subscription “${sub.name}”?`,
                          primaryAction: {
                            title: "Remove",
                            style: Alert.ActionStyle.Destructive,
                          },
                        })
                      ) {
                        await withToast(
                          `Removing ${sub.name}`,
                          async (toast) => {
                            const store = await removeSubscription(sub.id);
                            updateApplyStoreToast(
                              toast,
                              await applyStore(store),
                              `Removed ${sub.name}`,
                            );
                          },
                        );
                        revalidate();
                      }
                    }}
                  />
                  {maintenanceSection()}
                </ActionPanel>
              }
            />
          );
        })}
        {data && data.store.subscriptions.length === 0 && (
          <List.Item
            title="No subscriptions yet"
            icon={Icon.Plus}
            actions={<ActionPanel>{newSubscriptionAction()}</ActionPanel>}
          />
        )}
      </List.Section>
    </List>
  );
}
