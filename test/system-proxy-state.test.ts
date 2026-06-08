import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isExpectedSystemProxy,
  parseScutilProxy,
} from "../src/lib/system-proxy-state";

describe("system proxy state", () => {
  it("treats disabled effective proxy settings as off", () => {
    const state = parseScutilProxy(`<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.1
    1 : localhost
  }
  HTTPEnable : 0
  HTTPSEnable : 0
  SOCKSEnable : 0
}`);

    assert.equal(isExpectedSystemProxy(state, 7890), false);
  });

  it("requires HTTP, HTTPS and SOCKS to target the mixed port", () => {
    const state = parseScutilProxy(`<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7890
  SOCKSProxy : 127.0.0.1
}`);

    assert.equal(isExpectedSystemProxy(state, 7890), true);
    assert.equal(isExpectedSystemProxy(state, 7897), false);
  });
});
