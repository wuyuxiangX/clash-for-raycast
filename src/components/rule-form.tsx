import {
  Action,
  ActionPanel,
  Form,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { applyStore } from "../lib/apply-store";
import { AUTO_GROUP, MANUAL_GROUP, TOP_GROUP } from "../lib/config-model";
import { addCustomRule, updateCustomRule } from "../lib/store";
import { CustomGroup } from "../lib/types";
import { updateApplyStoreToast, withToast } from "./apply-toast";

const RULE_TYPES = [
  "DOMAIN-SUFFIX",
  "DOMAIN",
  "DOMAIN-KEYWORD",
  "IP-CIDR",
  "IP-CIDR6",
  "GEOSITE",
  "GEOIP",
  "PROCESS-NAME",
];

const NO_RESOLVE_TYPES = new Set(["IP-CIDR", "IP-CIDR6", "GEOIP"]);

interface ParsedRule {
  type: string;
  value: string;
  target: string;
}

/** Parse "TYPE,VALUE,TARGET[,no-resolve]" back into its parts for editing. */
function parseRule(rule: string): ParsedRule {
  const parts = rule.split(",").map((p) => p.trim());
  return {
    type: parts[0] ?? "DOMAIN-SUFFIX",
    value: parts[1] ?? "",
    target: parts[2] ?? "DIRECT",
  };
}

function buildRule(type: string, value: string, target: string): string {
  const base = `${type},${value},${target}`;
  return NO_RESOLVE_TYPES.has(type) ? `${base},no-resolve` : base;
}

export function RuleForm({
  existing,
  customGroups,
  onDone,
}: {
  /** Editing an existing rule: its index and raw string. Omit to add a new one. */
  existing?: { index: number; rule: string };
  customGroups: CustomGroup[];
  onDone: () => void;
}) {
  const { pop } = useNavigation();
  const parsed = existing ? parseRule(existing.rule) : undefined;

  const targets = [
    "DIRECT",
    "REJECT",
    TOP_GROUP,
    AUTO_GROUP,
    MANUAL_GROUP,
    ...customGroups.map((g) => g.name),
  ];

  return (
    <Form
      navigationTitle={existing ? "Edit Rule" : "Add Rule"}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={existing ? "Save" : "Add"}
            onSubmit={async (values: {
              type: string;
              value: string;
              target: string;
            }) => {
              const value = values.value.trim();
              if (!value) {
                await showToast({
                  style: Toast.Style.Failure,
                  title: "Value is required",
                });
                return;
              }
              const rule = buildRule(values.type, value, values.target);
              const saved = await withToast(
                existing ? "Saving rule" : "Adding rule",
                async (toast) => {
                  const store = existing
                    ? await updateCustomRule(existing.index, rule)
                    : await addCustomRule(rule);
                  updateApplyStoreToast(
                    toast,
                    await applyStore(store),
                    existing ? "Rule saved" : "Rule added",
                  );
                },
              );
              if (!saved) return;
              pop();
              onDone();
            }}
          />
        </ActionPanel>
      }
    >
      <Form.Dropdown id="type" title="Type" defaultValue={parsed?.type}>
        {RULE_TYPES.map((t) => (
          <Form.Dropdown.Item key={t} value={t} title={t} />
        ))}
      </Form.Dropdown>
      <Form.TextField
        id="value"
        title="Value"
        placeholder="e.g. example.com or 8.8.8.8/32"
        defaultValue={parsed?.value}
      />
      <Form.Dropdown id="target" title="Target" defaultValue={parsed?.target}>
        {targets.map((t) => (
          <Form.Dropdown.Item key={t} value={t} title={t} />
        ))}
      </Form.Dropdown>
    </Form>
  );
}
