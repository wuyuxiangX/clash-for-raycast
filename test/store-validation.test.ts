import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AUTO_GROUP } from "../src/lib/config-model";
import { normalizeCustomGroup } from "../src/lib/store-validation";
import { CustomGroup } from "../src/lib/types";

const existing: CustomGroup[] = [
  {
    id: "group-1",
    name: "Existing",
    nodes: ["a"],
    strategy: "url-test",
  },
];

describe("normalizeCustomGroup", () => {
  it("trims the name, removes duplicate nodes, and clears unused provider preference", () => {
    assert.deepEqual(
      normalizeCustomGroup(
        {
          name: "  New Group  ",
          nodes: [" node-a ", "node-a", "node-b", ""],
          strategy: "select",
          preferredSubscriptionId: "sub-1",
        },
        existing,
      ),
      {
        name: "New Group",
        nodes: ["node-a", "node-b"],
        strategy: "select",
        preferredSubscriptionId: undefined,
      },
    );
  });

  it("allows editing an existing group without treating its own name as duplicate", () => {
    assert.equal(
      normalizeCustomGroup(
        {
          id: "group-1",
          name: "Existing",
          nodes: ["a"],
          strategy: "url-test",
        },
        existing,
      ).name,
      "Existing",
    );
  });

  it("accepts manual select custom groups", () => {
    assert.equal(
      normalizeCustomGroup(
        {
          name: "Manual Pick",
          nodes: ["a"],
          strategy: "select",
        },
        existing,
      ).strategy,
      "select",
    );
  });

  it("rejects reserved generated group names", () => {
    assert.throws(
      () =>
        normalizeCustomGroup(
          { name: AUTO_GROUP, nodes: ["a"], strategy: "url-test" },
          existing,
        ),
      /reserved/,
    );
  });

  it("rejects duplicate custom group names", () => {
    assert.throws(
      () =>
        normalizeCustomGroup(
          { name: "Existing", nodes: ["a"], strategy: "url-test" },
          existing,
        ),
      /already exists/,
    );
  });

  it("rejects empty picked nodes", () => {
    assert.throws(
      () =>
        normalizeCustomGroup(
          { name: "Empty", nodes: ["  "], strategy: "url-test" },
          existing,
        ),
      /Pick at least one node/,
    );
  });

  it("rejects hidden legacy strategies", () => {
    assert.throws(
      () =>
        normalizeCustomGroup(
          { name: "Legacy", nodes: ["a"], strategy: "fallback" },
          existing,
        ),
      /Unsupported custom group strategy/,
    );
  });
});
