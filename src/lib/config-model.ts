import { CustomGroup, Store, Subscription } from "./types";

export const TOP_GROUP = "PROXY";
export const AUTO_GROUP = "Auto";
export const MANUAL_GROUP = "Manual";
export const BUILT_IN_RULES_BEFORE_CUSTOM = [
  "RULE-SET,private_domain,DIRECT",
  "RULE-SET,private_ip,DIRECT,no-resolve",
];
export const BUILT_IN_RULES_AFTER_CUSTOM = [
  "RULE-SET,ads_domain,REJECT",
  "DOMAIN-SUFFIX,wechat.com,DIRECT",
  "DOMAIN-SUFFIX,weixin.qq.com,DIRECT",
  "DOMAIN-SUFFIX,qq.com,DIRECT",
  "DOMAIN-SUFFIX,qpic.cn,DIRECT",
  "DOMAIN-SUFFIX,gtimg.com,DIRECT",
  "DOMAIN-SUFFIX,tencent.com,DIRECT",
  "DOMAIN-SUFFIX,myqcloud.com,DIRECT",
  "DOMAIN-SUFFIX,raycast.com,DIRECT",
  "DOMAIN-SUFFIX,github.com,PROXY",
  "DOMAIN-SUFFIX,github.io,PROXY",
  "DOMAIN-SUFFIX,githubassets.com,PROXY",
  "DOMAIN-SUFFIX,githubusercontent.com,PROXY",
  "DOMAIN-SUFFIX,ghcr.io,PROXY",
  "DOMAIN-SUFFIX,githubcopilot.com,PROXY",
  "DOMAIN-SUFFIX,google.com,PROXY",
  "DOMAIN-SUFFIX,googleapis.com,PROXY",
  "DOMAIN-SUFFIX,googleapis.cn,PROXY",
  "DOMAIN-SUFFIX,gstatic.com,PROXY",
  "DOMAIN-SUFFIX,googleusercontent.com,PROXY",
  "DOMAIN-SUFFIX,googlevideo.com,PROXY",
  "DOMAIN-SUFFIX,youtube.com,PROXY",
  "DOMAIN-SUFFIX,youtu.be,PROXY",
  "DOMAIN-SUFFIX,ytimg.com,PROXY",
  "DOMAIN-SUFFIX,twitter.com,PROXY",
  "DOMAIN-SUFFIX,x.com,PROXY",
  "DOMAIN-SUFFIX,t.co,PROXY",
  "DOMAIN-SUFFIX,twimg.com,PROXY",
  "DOMAIN-SUFFIX,telegram.org,PROXY",
  "DOMAIN-SUFFIX,t.me,PROXY",
  "DOMAIN-SUFFIX,telegram.me,PROXY",
  "DOMAIN-SUFFIX,netflix.com,PROXY",
  "DOMAIN-SUFFIX,netflix.net,PROXY",
  "DOMAIN-SUFFIX,nflxvideo.net,PROXY",
  "DOMAIN-SUFFIX,nflximg.net,PROXY",
  "RULE-SET,github_domain,PROXY",
  "RULE-SET,google_domain,PROXY",
  "RULE-SET,youtube_domain,PROXY",
  "RULE-SET,twitter_domain,PROXY",
  "RULE-SET,telegram_domain,PROXY",
  "RULE-SET,netflix_domain,PROXY",
  "RULE-SET,tencent_domain,DIRECT",
  "RULE-SET,apple_domain,DIRECT",
  "RULE-SET,microsoft_domain,DIRECT",
  "RULE-SET,cn_domain,DIRECT",
  "RULE-SET,cn_ip,DIRECT,no-resolve",
  `RULE-SET,geolocation_non_cn,${TOP_GROUP}`,
  `MATCH,${TOP_GROUP}`,
];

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

const HEALTH_CHECK_INTERVAL = 60;
const HEALTH_CHECK_TIMEOUT = 5000;
const MAX_FAILED_TIMES = 1;
const URL_TEST_TOLERANCE = 50;

const groupHealthCheckExtra = (url: string) => ({
  url,
  interval: HEALTH_CHECK_INTERVAL,
  timeout: HEALTH_CHECK_TIMEOUT,
  lazy: false,
  "max-failed-times": MAX_FAILED_TIMES,
});
const urlTestExtra = (url: string) => ({
  ...groupHealthCheckExtra(url),
  tolerance: URL_TEST_TOLERANCE,
});
const fallbackExtra = groupHealthCheckExtra;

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

  if (group.strategy === "select") {
    return [
      {
        name: group.name,
        type: "select",
        use: relevantKeys,
        filter,
      },
    ];
  }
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

function metaRulesDatUrl(
  prefs: ConfigPrefs,
  type: "geosite" | "geoip",
  name: string,
): string {
  return `${prefs.downloadMirror}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/${type}/${name}.mrs`;
}

function buildRuleProviders(prefs: ConfigPrefs): Record<string, object> {
  const domain = (name: string) => ({
    type: "http",
    interval: 86400,
    behavior: "domain",
    format: "mrs",
    url: metaRulesDatUrl(prefs, "geosite", name),
  });
  const ip = (name: string) => ({
    type: "http",
    interval: 86400,
    behavior: "ipcidr",
    format: "mrs",
    url: metaRulesDatUrl(prefs, "geoip", name),
  });

  return {
    private_domain: domain("private"),
    private_ip: ip("private"),
    ads_domain: domain("category-ads-all"),
    tencent_domain: domain("tencent"),
    apple_domain: domain("apple"),
    microsoft_domain: domain("microsoft"),
    cn_domain: domain("cn"),
    cn_ip: ip("cn"),
    github_domain: domain("github"),
    google_domain: domain("google"),
    youtube_domain: domain("youtube"),
    twitter_domain: domain("twitter"),
    telegram_domain: domain("telegram"),
    netflix_domain: domain("netflix"),
    geolocation_non_cn: domain("geolocation-!cn"),
  };
}

export function buildConfigRules(customRules: string[] = []): string[] {
  return [
    ...BUILT_IN_RULES_BEFORE_CUSTOM,
    ...customRules,
    ...BUILT_IN_RULES_AFTER_CUSTOM,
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
        interval: HEALTH_CHECK_INTERVAL,
        timeout: HEALTH_CHECK_TIMEOUT,
        lazy: false,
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
    "rule-providers": buildRuleProviders(prefs),
    "proxy-groups": proxyGroups,
    rules: buildConfigRules(store.customRules),
  };
}
