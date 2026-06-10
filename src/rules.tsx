import {
  Action,
  ActionPanel,
  Color,
  Icon,
  List,
  useNavigation,
} from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { applyStore } from "./lib/apply-store";
import {
  BUILT_IN_RULES_AFTER_CUSTOM,
  BUILT_IN_RULES_BEFORE_CUSTOM,
} from "./lib/config-model";
import { moveCustomRule, readStore, removeCustomRule } from "./lib/store";
import { RuleForm } from "./components/rule-form";
import { updateApplyStoreToast, withToast } from "./components/apply-toast";

type RuleSource = "Built-in" | "Custom";
const RULE_DETAIL_LIMIT = 2000;
const META_RULES_BASE =
  "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo";

const RULE_SET_SOURCES: Record<
  string,
  { title: string; behavior: string; url: string }
> = {
  private_domain: {
    title: "Private Domains",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/private.list`,
  },
  private_ip: {
    title: "Private IP",
    behavior: "IPCIDR",
    url: `${META_RULES_BASE}/geoip/private.list`,
  },
  ads_domain: {
    title: "Ads",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/category-ads-all.list`,
  },
  tencent_domain: {
    title: "Tencent",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/tencent.list`,
  },
  apple_domain: {
    title: "Apple",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/apple.list`,
  },
  microsoft_domain: {
    title: "Microsoft",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/microsoft.list`,
  },
  cn_domain: {
    title: "China Domains",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/cn.list`,
  },
  cn_ip: {
    title: "China IP",
    behavior: "IPCIDR",
    url: `${META_RULES_BASE}/geoip/cn.list`,
  },
  github_domain: {
    title: "GitHub",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/github.list`,
  },
  google_domain: {
    title: "Google",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/google.list`,
  },
  youtube_domain: {
    title: "YouTube",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/youtube.list`,
  },
  twitter_domain: {
    title: "Twitter",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/twitter.list`,
  },
  telegram_domain: {
    title: "Telegram",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/telegram.list`,
  },
  netflix_domain: {
    title: "Netflix",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/netflix.list`,
  },
  geolocation_non_cn: {
    title: "Non-China Geolocation",
    behavior: "Domain",
    url: `${META_RULES_BASE}/geosite/geolocation-!cn.list`,
  },
};

interface RuleRow {
  rule: string;
  source: RuleSource;
  index: number;
  customIndex?: number;
}

function ruleParts(rule: string): string[] {
  return rule.split(",").map((p) => p.trim());
}

/** Target is the last token, unless it is the "no-resolve" flag. */
function ruleTarget(rule: string): string {
  const parts = ruleParts(rule);
  const last = parts[parts.length - 1];
  return last === "no-resolve" ? (parts[parts.length - 2] ?? "") : last;
}

function ruleType(rule: string): string {
  return ruleParts(rule)[0] ?? "RULE";
}

function ruleSetName(rule: string): string | undefined {
  const [type, name] = ruleParts(rule);
  return type === "RULE-SET" ? name : undefined;
}

function parseRuleDetail(rule: string): {
  type: string;
  value: string;
  target: string;
} {
  const parts = ruleParts(rule);
  const target = ruleTarget(rule);
  return {
    type: parts[0] ?? "",
    value: parts[0] === "MATCH" ? "All unmatched traffic" : (parts[1] ?? ""),
    target,
  };
}

function targetColor(target: string): Color {
  switch (target) {
    case "DIRECT":
      return Color.Green;
    case "REJECT":
      return Color.Red;
    case "PROXY":
      return Color.Blue;
    case "Auto":
      return Color.Purple;
    case "Manual":
      return Color.Yellow;
    default:
      return Color.SecondaryText;
  }
}

function sourceColor(source: RuleSource): Color {
  return source === "Custom" ? Color.Orange : Color.SecondaryText;
}

function currentRuleRows(customRules: string[]): RuleRow[] {
  let index = 0;
  return [
    ...BUILT_IN_RULES_BEFORE_CUSTOM.map((rule) => ({
      rule,
      source: "Built-in" as const,
      index: ++index,
    })),
    ...customRules.map((rule, customIndex) => ({
      rule,
      source: "Custom" as const,
      customIndex,
      index: ++index,
    })),
    ...BUILT_IN_RULES_AFTER_CUSTOM.map((rule) => ({
      rule,
      source: "Built-in" as const,
      index: ++index,
    })),
  ];
}

function RuleDetails({ row }: { row: RuleRow }) {
  const detail = parseRuleDetail(row.rule);
  const provider = ruleSetName(row.rule);
  const source = provider ? RULE_SET_SOURCES[provider] : undefined;
  const { data, isLoading } = useCachedPromise(
    async (url?: string) => {
      if (!url) return undefined;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`Fetch rule source failed: ${res.status}`);
      const lines = (await res.text())
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"));
      return {
        total: lines.length,
        visible: lines.slice(0, RULE_DETAIL_LIMIT),
      };
    },
    [source?.url],
  );

  const items = data?.visible ?? [];
  const total = data?.total ?? items.length;

  return (
    <List
      isLoading={isLoading}
      navigationTitle={source?.title ?? detail.value ?? detail.type}
    >
      <List.Section title="Rule">
        <List.Item
          icon={Icon.Filter}
          title={row.rule}
          accessories={[
            { text: detail.type },
            { tag: { value: row.source, color: sourceColor(row.source) } },
            {
              tag: {
                value: detail.target,
                color: targetColor(detail.target),
              },
            },
          ]}
          actions={
            <ActionPanel>
              <Action.CopyToClipboard title="Copy Rule" content={row.rule} />
              {source ? (
                <Action.Open title="Open Rule Source" target={source.url} />
              ) : null}
            </ActionPanel>
          }
        />
      </List.Section>

      {source ? (
        <List.Section
          title={`${source.title} (${Math.min(total, RULE_DETAIL_LIMIT)}/${total})`}
        >
          {items.map((item, index) => (
            <List.Item
              key={`${index}-${item}`}
              icon={Icon.Dot}
              title={item}
              accessories={[
                { text: `#${index + 1}` },
                { text: source.behavior },
              ]}
              actions={
                <ActionPanel>
                  <Action.CopyToClipboard title="Copy Rule" content={item} />
                  <Action.Open title="Open Rule Source" target={source.url} />
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      ) : null}
    </List>
  );
}

export default function Rules() {
  const { push } = useNavigation();
  const { data, isLoading, revalidate } = useCachedPromise(readStore);
  const customRules = data?.customRules ?? [];
  const customGroups = data?.customGroups ?? [];
  const currentRules = currentRuleRows(customRules);

  function addRuleAction() {
    return (
      <Action
        title="Add Custom Rule"
        icon={Icon.Plus}
        shortcut={{ modifiers: ["cmd"], key: "n" }}
        onAction={() =>
          push(<RuleForm customGroups={customGroups} onDone={revalidate} />)
        }
      />
    );
  }

  function viewRuleDetailsAction(row: RuleRow) {
    return (
      <Action
        title="View Rule Details"
        icon={Icon.List}
        onAction={() => push(<RuleDetails row={row} />)}
      />
    );
  }

  function customRuleActions(row: RuleRow) {
    const index = row.customIndex ?? 0;
    return (
      <ActionPanel>
        {viewRuleDetailsAction(row)}
        <Action
          title="Edit Rule"
          icon={Icon.Pencil}
          shortcut={{ modifiers: ["cmd"], key: "e" }}
          onAction={() =>
            push(
              <RuleForm
                existing={{ index, rule: row.rule }}
                customGroups={customGroups}
                onDone={revalidate}
              />,
            )
          }
        />
        {addRuleAction()}
        <Action.CopyToClipboard title="Copy Rule" content={row.rule} />
        <Action
          title="Delete Rule"
          icon={Icon.Trash}
          style={Action.Style.Destructive}
          shortcut={{ modifiers: ["ctrl"], key: "x" }}
          onAction={async () => {
            await withToast("Deleting rule", async (toast) => {
              const store = await removeCustomRule(index);
              updateApplyStoreToast(
                toast,
                await applyStore(store),
                "Rule deleted",
              );
            });
            revalidate();
          }}
        />
        <Action
          title="Move up"
          icon={Icon.ArrowUp}
          shortcut={{ modifiers: ["cmd", "opt"], key: "arrowUp" }}
          onAction={async () => {
            await withToast("Moving rule", async (toast) => {
              const store = await moveCustomRule(index, -1);
              updateApplyStoreToast(
                toast,
                await applyStore(store),
                "Rule moved",
              );
            });
            revalidate();
          }}
        />
        <Action
          title="Move Down"
          icon={Icon.ArrowDown}
          shortcut={{ modifiers: ["cmd", "opt"], key: "arrowDown" }}
          onAction={async () => {
            await withToast("Moving rule", async (toast) => {
              const store = await moveCustomRule(index, 1);
              updateApplyStoreToast(
                toast,
                await applyStore(store),
                "Rule moved",
              );
            });
            revalidate();
          }}
        />
      </ActionPanel>
    );
  }

  function readOnlyRuleActions(row: RuleRow) {
    return (
      <ActionPanel>
        {viewRuleDetailsAction(row)}
        {addRuleAction()}
        <Action.CopyToClipboard title="Copy Rule" content={row.rule} />
      </ActionPanel>
    );
  }

  function ruleAccessories(row: RuleRow): List.Item.Accessory[] {
    const target = ruleTarget(row.rule);
    return [
      { text: `#${row.index}` },
      { tag: { value: row.source, color: sourceColor(row.source) } },
      { tag: { value: target, color: targetColor(target) } },
    ];
  }

  return (
    <List isLoading={isLoading}>
      <List.Section title={`Rules (${currentRules.length})`}>
        {currentRules.map((row) => (
          <List.Item
            key={`current-${row.index}-${row.rule}`}
            icon={row.source === "Custom" ? Icon.Pencil : Icon.Filter}
            title={row.rule}
            accessories={[
              { text: `#${row.index}` },
              { text: ruleType(row.rule) },
              ...ruleAccessories(row).slice(1),
            ]}
            actions={
              row.customIndex === undefined
                ? readOnlyRuleActions(row)
                : customRuleActions(row)
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
