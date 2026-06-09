import { Action, ActionPanel, Icon, List, useNavigation } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { applyStore } from "./lib/apply-store";
import { moveCustomRule, readStore, removeCustomRule } from "./lib/store";
import { RuleForm } from "./components/rule-form";
import { updateApplyStoreToast, withToast } from "./components/apply-toast";

/** Target is the last token, unless it is the "no-resolve" flag. */
function ruleTarget(rule: string): string {
  const parts = rule.split(",").map((p) => p.trim());
  const last = parts[parts.length - 1];
  return last === "no-resolve" ? (parts[parts.length - 2] ?? "") : last;
}

export default function Rules() {
  const { push } = useNavigation();
  const { data, isLoading, revalidate } = useCachedPromise(readStore);
  const rules = data?.customRules ?? [];
  const customGroups = data?.customGroups ?? [];

  return (
    <List isLoading={isLoading}>
      <List.EmptyView
        icon={Icon.Filter}
        title="No custom rules"
        description="Add a rule to route specific traffic through DIRECT, REJECT, or a proxy group."
        actions={
          <ActionPanel>
            <Action
              title="Add Rule"
              icon={Icon.Plus}
              onAction={() =>
                push(
                  <RuleForm customGroups={customGroups} onDone={revalidate} />,
                )
              }
            />
          </ActionPanel>
        }
      />
      {rules.map((rule, index) => (
        <List.Item
          key={`${index}-${rule}`}
          icon={Icon.Filter}
          title={rule}
          accessories={[{ tag: ruleTarget(rule) }]}
          actions={
            <ActionPanel>
              <Action
                title="Edit Rule"
                icon={Icon.Pencil}
                onAction={() =>
                  push(
                    <RuleForm
                      existing={{ index, rule }}
                      customGroups={customGroups}
                      onDone={revalidate}
                    />,
                  )
                }
              />
              <Action
                title="Add Rule"
                icon={Icon.Plus}
                shortcut={{ modifiers: ["cmd"], key: "n" }}
                onAction={() =>
                  push(
                    <RuleForm
                      customGroups={customGroups}
                      onDone={revalidate}
                    />,
                  )
                }
              />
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
          }
        />
      ))}
    </List>
  );
}
