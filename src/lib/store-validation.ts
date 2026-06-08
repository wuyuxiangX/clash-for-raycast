import { AUTO_GROUP, MANUAL_GROUP, TOP_GROUP } from "./config-model";
import { CustomGroup } from "./types";

export type CustomGroupInput = Omit<CustomGroup, "id"> & { id?: string };

const CUSTOM_GROUP_STRATEGIES = new Set<CustomGroup["strategy"]>([
  "url-test",
  "fallback",
  "provider",
]);

export const RESERVED_CUSTOM_GROUP_NAMES = new Set([
  TOP_GROUP,
  AUTO_GROUP,
  MANUAL_GROUP,
]);

export function normalizeCustomGroup(
  group: CustomGroupInput,
  existingGroups: CustomGroup[],
): CustomGroupInput {
  const name = group.name.trim();
  if (!name) throw new Error("Group name is required");
  if (RESERVED_CUSTOM_GROUP_NAMES.has(name)) {
    throw new Error(`"${name}" is reserved by the generated config`);
  }

  const duplicate = existingGroups.find(
    (existing) => existing.name === name && existing.id !== group.id,
  );
  if (duplicate)
    throw new Error(`A custom group named "${name}" already exists`);

  const nodes = [...new Set(group.nodes.map((node) => node.trim()))].filter(
    Boolean,
  );
  if (nodes.length === 0) throw new Error("Pick at least one node");

  if (!CUSTOM_GROUP_STRATEGIES.has(group.strategy)) {
    throw new Error(`Unsupported custom group strategy: ${group.strategy}`);
  }

  return {
    ...group,
    name,
    nodes,
    preferredSubscriptionId:
      group.strategy === "provider" ? group.preferredSubscriptionId : undefined,
  };
}
