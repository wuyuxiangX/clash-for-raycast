import {
  Action,
  ActionPanel,
  Form,
  showToast,
  Toast,
  useNavigation,
} from "@raycast/api";
import { applyStore, ApplyStoreResult } from "../lib/apply-store";
import { addSubscription, updateSubscription } from "../lib/store";
import { Subscription } from "../lib/types";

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

export function SubscriptionForm({
  existing,
  onDone,
}: {
  existing?: Subscription;
  onDone: () => void;
}) {
  const { pop } = useNavigation();
  return (
    <Form
      navigationTitle={existing ? "Edit Subscription" : "Add Subscription"}
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title={existing ? "Save" : "Add"}
            onSubmit={async (values: { name: string; url: string }) => {
              const name = values.name.trim();
              const url = values.url.trim();
              if (!name || !url.startsWith("http")) {
                await showToast({
                  style: Toast.Style.Failure,
                  title: "Name and a valid subscription URL are required",
                });
                return;
              }
              const saved = await withToast(
                existing ? "Saving subscription" : `Adding ${name}`,
                async (toast) => {
                  const store = existing
                    ? await updateSubscription(existing.id, { name, url })
                    : await addSubscription(name, url);
                  updateApplyStoreToast(
                    toast,
                    await applyStore(store),
                    existing ? "Subscription saved" : `Added ${name}`,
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
      <Form.TextField
        id="name"
        title="Name"
        placeholder="Provider name (used as group prefix)"
        defaultValue={existing?.name}
      />
      <Form.TextField
        id="url"
        title="Subscription URL"
        placeholder="https://..."
        defaultValue={existing?.url}
      />
    </Form>
  );
}
