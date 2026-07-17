import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTO_GROUP,
  buildConfigFromProviderNodes,
  buildConfigRules,
  ConfigPrefs,
  MANUAL_GROUP,
  ProviderNodes,
  providerKey,
  TOP_GROUP,
} from "../src/lib/config-model";
import { CustomGroup, Store, Subscription } from "../src/lib/types";

interface ProxyGroupConfig {
  name: string;
  type: string;
  proxies?: string[];
  use?: string[];
  filter?: string;
  hidden?: boolean;
  url?: string;
  interval?: number;
  timeout?: number;
  lazy?: boolean;
  "max-failed-times"?: number;
  tolerance?: number;
}

interface ProxyProviderConfig {
  "health-check"?: {
    enable: boolean;
    url: string;
    interval: number;
    timeout: number;
    lazy: boolean;
  };
}

interface GeneratedConfig {
  "proxy-providers": Record<string, object>;
  "rule-providers": Record<string, object>;
  "proxy-groups": ProxyGroupConfig[];
  rules: string[];
}

const prefs: ConfigPrefs = {
  mixedPort: 7890,
  controllerPort: 9090,
  latencyTestUrl: "https://example.com/204",
  downloadMirror: "https://mirror.example/",
  allowLan: false,
};

function sub(id: string, name: string, enabled = true): Subscription {
  return {
    id,
    name,
    enabled,
    url: `https://example.com/${id}`,
  };
}

function store(
  subscriptions: Subscription[],
  customGroups: CustomGroup[] = [],
  customRules: string[] = [],
): Store {
  return {
    runtime: { mixedPort: 7890, controllerPort: 9090, secret: "secret" },
    subscriptions,
    customGroups,
    customRules,
  };
}

function provider(entries: [Subscription, string[]][]): ProviderNodes {
  const all = new Set<string>();
  const bySub: Record<string, Set<string>> = {};
  for (const [subscription, nodes] of entries) {
    bySub[subscription.id] = new Set(nodes);
    for (const node of nodes) all.add(node);
  }
  return { all, bySub };
}

function config(value: object): GeneratedConfig {
  return value as GeneratedConfig;
}

function group(cfg: GeneratedConfig, name: string): ProxyGroupConfig {
  const found = cfg["proxy-groups"].find((item) => item.name === name);
  assert.ok(found, `expected group ${name}`);
  return found;
}

function proxyProvider(
  cfg: GeneratedConfig,
  sub: Subscription,
): ProxyProviderConfig {
  const found = cfg["proxy-providers"][providerKey(sub)];
  assert.ok(found, `expected provider ${sub.name}`);
  return found as ProxyProviderConfig;
}

describe("buildConfigFromProviderNodes", () => {
  it("falls back to a DIRECT-only top group without enabled subscriptions", () => {
    const cfg = config(buildConfigFromProviderNodes(store([]), prefs, null));

    assert.deepEqual(cfg["proxy-providers"], {});
    assert.deepEqual(cfg["proxy-groups"], [
      { name: TOP_GROUP, type: "select", proxies: ["DIRECT"] },
    ]);
  });

  it("uses provider keys and an exact filter for fallback custom groups", () => {
    const first = sub("11111111-aaaa", "First");
    const second = sub("22222222-bbbb", "Second");
    const cfg = config(
      buildConfigFromProviderNodes(
        store(
          [first, second],
          [
            {
              id: "group-1",
              name: "Picked",
              nodes: ["node+1", "node.2"],
              strategy: "fallback",
            },
          ],
        ),
        prefs,
        provider([
          [first, ["node+1"]],
          [second, ["node.2"]],
        ]),
      ),
    );

    const picked = group(cfg, "Picked");
    assert.equal(picked.type, "fallback");
    assert.deepEqual(picked.use, [providerKey(first), providerKey(second)]);
    assert.equal(picked.filter, "^(node\\+1|node\\.2)$");
    assert.equal(picked.proxies, undefined);
  });

  it("builds manual select custom groups from picked nodes", () => {
    const first = sub("11111111-aaaa", "First");
    const cfg = config(
      buildConfigFromProviderNodes(
        store(
          [first],
          [
            {
              id: "group-1",
              name: "Manual Pick",
              nodes: ["node-a", "node-b"],
              strategy: "select",
            },
          ],
        ),
        prefs,
        provider([[first, ["node-a", "node-b"]]]),
      ),
    );

    assert.deepEqual(group(cfg, "Manual Pick"), {
      name: "Manual Pick",
      type: "select",
      use: [providerKey(first)],
      filter: "^(node-a|node-b)$",
    });
  });

  it("builds provider-priority groups as hidden per-provider url-tests", () => {
    const first = sub("11111111-aaaa", "First");
    const second = sub("22222222-bbbb", "Second");
    const cfg = config(
      buildConfigFromProviderNodes(
        store(
          [first, second],
          [
            {
              id: "group-1",
              name: "Regional",
              nodes: ["first-a", "second-a", "second-b"],
              strategy: "provider",
              preferredSubscriptionId: second.id,
            },
          ],
        ),
        prefs,
        provider([
          [first, ["first-a"]],
          [second, ["second-a", "second-b"]],
        ]),
      ),
    );

    assert.deepEqual(group(cfg, TOP_GROUP).proxies, [
      "Regional",
      AUTO_GROUP,
      MANUAL_GROUP,
    ]);
    assert.deepEqual(group(cfg, "Regional").proxies, [
      "Regional · Second",
      "Regional · First",
    ]);
    assert.deepEqual(group(cfg, "Regional · Second"), {
      name: "Regional · Second",
      type: "url-test",
      use: [providerKey(second)],
      filter: "^(second-a|second-b)$",
      hidden: true,
      url: prefs.latencyTestUrl,
      interval: 60,
      timeout: 5000,
      lazy: false,
      "max-failed-times": 1,
      tolerance: 50,
    });
  });

  it("uses active health checks for built-in auto groups and providers", () => {
    const first = sub("11111111-aaaa", "First");
    const cfg = config(
      buildConfigFromProviderNodes(
        store([first]),
        prefs,
        provider([[first, ["node-a"]]]),
      ),
    );

    assert.deepEqual(group(cfg, AUTO_GROUP), {
      name: AUTO_GROUP,
      type: "url-test",
      use: [providerKey(first)],
      url: prefs.latencyTestUrl,
      interval: 60,
      timeout: 5000,
      lazy: false,
      "max-failed-times": 1,
      tolerance: 50,
    });
    assert.deepEqual(proxyProvider(cfg, first)["health-check"], {
      enable: true,
      url: prefs.latencyTestUrl,
      interval: 60,
      timeout: 5000,
      lazy: false,
    });
  });

  it("prunes picked nodes that disappeared from provider cache", () => {
    const first = sub("11111111-aaaa", "First");
    const cfg = config(
      buildConfigFromProviderNodes(
        store(
          [first],
          [
            {
              id: "group-1",
              name: "Picked",
              nodes: ["live", "missing"],
              strategy: "url-test",
            },
          ],
        ),
        prefs,
        provider([[first, ["live"]]]),
      ),
    );

    assert.deepEqual(group(cfg, "Picked"), {
      name: "Picked",
      type: "url-test",
      use: [providerKey(first)],
      filter: "^(live)$",
      url: prefs.latencyTestUrl,
      interval: 60,
      timeout: 5000,
      lazy: false,
      "max-failed-times": 1,
      tolerance: 50,
    });
  });

  it("adds remote rule providers for the common rules", () => {
    const cfg = config(buildConfigFromProviderNodes(store([]), prefs, null));

    assert.deepEqual(cfg["rule-providers"].cn_domain, {
      type: "http",
      interval: 86400,
      behavior: "domain",
      format: "mrs",
      url: `${prefs.downloadMirror}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/cn.mrs`,
    });
    assert.deepEqual(cfg["rule-providers"].cn_ip, {
      type: "http",
      interval: 86400,
      behavior: "ipcidr",
      format: "mrs",
      url: `${prefs.downloadMirror}https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geoip/cn.mrs`,
    });
  });

  it("routes raycast.com DIRECT before proxy rule sets", () => {
    const cfg = config(buildConfigFromProviderNodes(store([]), prefs, null));

    const directIdx = cfg.rules.indexOf("DOMAIN-SUFFIX,raycast.com,DIRECT");
    const proxyIdx = cfg.rules.indexOf("RULE-SET,google_domain,PROXY");
    assert.ok(directIdx >= 0, "expected a raycast.com DIRECT rule");
    assert.ok(directIdx < proxyIdx, "raycast rule must precede proxy rules");
  });

  it("injects custom rules ahead of the built-in defaults", () => {
    const cfg = config(
      buildConfigFromProviderNodes(
        store([], [], ["DOMAIN-SUFFIX,example.com,REJECT"]),
        prefs,
        null,
      ),
    );

    const customIdx = cfg.rules.indexOf("DOMAIN-SUFFIX,example.com,REJECT");
    const adsIdx = cfg.rules.indexOf("RULE-SET,ads_domain,REJECT");
    assert.ok(customIdx >= 0, "expected the custom rule to be present");
    assert.ok(customIdx < adsIdx, "custom rules must precede built-in defaults");
  });

  it("keeps proxy service rules ahead of broad direct rule sets", () => {
    const cfg = config(buildConfigFromProviderNodes(store([]), prefs, null));
    const broadDirectRules = [
      "RULE-SET,tencent_domain,DIRECT",
      "RULE-SET,apple_domain,DIRECT",
      "RULE-SET,microsoft_domain,DIRECT",
      "RULE-SET,cn_domain,DIRECT",
      "RULE-SET,cn_ip,DIRECT,no-resolve",
    ];
    const proxyRules = [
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
    ];
    const firstBroadDirectIdx = Math.min(
      ...broadDirectRules.map((rule) => cfg.rules.indexOf(rule)),
    );

    assert.ok(firstBroadDirectIdx >= 0, "expected broad direct rules");
    for (const rule of proxyRules) {
      const proxyIdx = cfg.rules.indexOf(rule);
      assert.ok(proxyIdx >= 0, `expected ${rule}`);
      assert.ok(
        proxyIdx < firstBroadDirectIdx,
        `${rule} must precede broad direct rules`,
      );
    }
  });
});

describe("buildConfigRules", () => {
  it("returns the full displayed rule order", () => {
    assert.deepEqual(buildConfigRules(["DOMAIN-SUFFIX,example.com,REJECT"]), [
      "RULE-SET,private_domain,DIRECT",
      "RULE-SET,private_ip,DIRECT,no-resolve",
      "DOMAIN-SUFFIX,example.com,REJECT",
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
    ]);
  });

  it("routes unmatched traffic through the top proxy group", () => {
    const rules = buildConfigRules();

    assert.equal(rules.at(-1), `MATCH,${TOP_GROUP}`);
  });
});
