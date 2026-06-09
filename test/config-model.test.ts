import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUTO_GROUP,
  buildConfigFromProviderNodes,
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
}

interface GeneratedConfig {
  "proxy-providers": Record<string, object>;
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
      interval: 300,
      tolerance: 50,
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

    assert.equal(group(cfg, "Picked").filter, "^(live)$");
  });

  it("routes raycast.com DIRECT before the MATCH catch-all", () => {
    const cfg = config(buildConfigFromProviderNodes(store([]), prefs, null));

    const directIdx = cfg.rules.indexOf("DOMAIN-SUFFIX,raycast.com,DIRECT");
    const matchIdx = cfg.rules.indexOf(`MATCH,${TOP_GROUP}`);
    assert.ok(directIdx >= 0, "expected a raycast.com DIRECT rule");
    assert.ok(directIdx < matchIdx, "raycast rule must precede MATCH");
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
    const cnIdx = cfg.rules.indexOf("GEOSITE,cn,DIRECT");
    assert.ok(customIdx >= 0, "expected the custom rule to be present");
    assert.ok(customIdx < cnIdx, "custom rules must precede built-in defaults");
  });
});
