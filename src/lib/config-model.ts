import { CustomGroup, Store, Subscription } from "./types";

export const TOP_GROUP = "PROXY";
export const AUTO_GROUP = "Auto";
export const MANUAL_GROUP = "Manual";

export interface ConfigPrefs {
  mixedPort: number;
  controllerPort: number;
  latencyTestUrl: string;
  downloadMirror: string;
  allowLan: boolean;
}

export interface ProviderNodes {
  all: Set<string>;
  bySub: Record<string, Set<string>>;
}

/** provider key must be a stable identifier; group names are user-facing */
export function providerKey(sub: Subscription): string {
  return `sub-${sub.id.slice(0, 8)}`;
}

const urlTestExtra = (url: string) => ({ url, interval: 300, tolerance: 50 });
const fallbackExtra = (url: string) => ({ url, interval: 300 });

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Core proxy-groups cannot reference proxy-provider nodes by name in their
 * `proxies` field. Provider nodes are only reachable through `use`, narrowed
 * by a filter over exact picked node names.
 */
function nodesFilter(names: string[]): string {
  return `^(${names.map(escapeRegex).join("|")})$`;
}

function buildCustomGroup(
  group: CustomGroup,
  nodes: string[],
  subs: Subscription[],
  provider: ProviderNodes | null,
  testUrl: string,
): object[] {
  const relevantKeys = (
    provider
      ? subs.filter((s) => nodes.some((n) => provider.bySub[s.id]?.has(n)))
      : subs
  ).map(providerKey);
  const filter = nodesFilter(nodes);

  if (group.strategy === "fallback") {
    return [
      {
        name: group.name,
        type: "fallback",
        use: relevantKeys,
        filter,
        ...fallbackExtra(testUrl),
      },
    ];
  }
  if (group.strategy === "provider" && provider) {
    const order = [
      ...subs.filter((s) => s.id === group.preferredSubscriptionId),
      ...subs.filter((s) => s.id !== group.preferredSubscriptionId),
    ];
    const subgroups = order
      .map((sub) => ({
        sub,
        members: nodes.filter((n) => provider.bySub[sub.id]?.has(n)),
      }))
      .filter(({ members }) => members.length > 0)
      .map(({ sub, members }) => ({
        name: `${group.name} · ${sub.name}`,
        type: "url-test",
        use: [providerKey(sub)],
        filter: nodesFilter(members),
        hidden: true,
        ...urlTestExtra(testUrl),
      }));
    if (subgroups.length > 1) {
      return [
        {
          name: group.name,
          type: "fallback",
          proxies: subgroups.map((g) => g.name),
          ...fallbackExtra(testUrl),
        },
        ...subgroups,
      ];
    }
  }
  return [
    {
      name: group.name,
      type: "url-test",
      use: relevantKeys,
      filter,
      ...urlTestExtra(testUrl),
    },
  ];
}

export function buildConfigFromProviderNodes(
  store: Store,
  prefs: ConfigPrefs,
  provider: ProviderNodes | null,
): object {
  const subs = store.subscriptions.filter((s) => s.enabled);
  const { secret } = store.runtime;
  const testUrl = prefs.latencyTestUrl;
  const geo = (file: string) =>
    `${prefs.downloadMirror}https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest/${file}`;

  const providers: Record<string, object> = {};
  for (const sub of subs) {
    providers[providerKey(sub)] = {
      type: "http",
      url: sub.url,
      path: `./providers/${providerKey(sub)}.yaml`,
      interval: 86400,
      "health-check": {
        enable: true,
        url: testUrl,
        interval: 300,
        timeout: 5000,
        lazy: true,
      },
    };
  }

  const allKeys = subs.map(providerKey);
  const liveGroups = store.customGroups
    .map((g) => ({
      group: g,
      nodes: provider ? g.nodes.filter((n) => provider.all.has(n)) : g.nodes,
    }))
    .filter(({ nodes }) => nodes.length > 0);
  const customGroups = liveGroups.flatMap(({ group, nodes }) =>
    buildCustomGroup(group, nodes, subs, provider, testUrl),
  );
  const customNames = liveGroups.map(({ group }) => group.name);

  const proxyGroups =
    subs.length === 0
      ? [{ name: TOP_GROUP, type: "select", proxies: ["DIRECT"] }]
      : [
          {
            name: TOP_GROUP,
            type: "select",
            proxies: [...customNames, AUTO_GROUP, MANUAL_GROUP],
          },
          ...customGroups,
          {
            name: AUTO_GROUP,
            type: "url-test",
            use: allKeys,
            ...urlTestExtra(testUrl),
          },
          {
            name: MANUAL_GROUP,
            type: "select",
            use: allKeys,
          },
        ];

  return {
    "mixed-port": prefs.mixedPort,
    "allow-lan": prefs.allowLan,
    mode: "rule",
    "log-level": "info",
    "external-controller": `127.0.0.1:${prefs.controllerPort}`,
    secret,
    profile: { "store-selected": true },
    "geox-url": { geosite: geo("geosite.dat"), mmdb: geo("geoip.metadb") },
    "proxy-providers": providers,
    "proxy-groups": proxyGroups,
    rules: [
      "GEOSITE,category-ads-all,REJECT",
      ...(store.customRules ?? []),
      "DOMAIN-SUFFIX,raycast.com,DIRECT",
      "GEOSITE,cn,DIRECT",
      "GEOIP,CN,DIRECT,no-resolve",
      `MATCH,${TOP_GROUP}`,
    ],
  };
}
