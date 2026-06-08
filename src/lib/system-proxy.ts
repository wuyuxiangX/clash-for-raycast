import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getRuntime } from "./store";

const execFileAsync = promisify(execFile);

export async function listServices(): Promise<string[]> {
  const { stdout } = await execFileAsync("networksetup", [
    "-listallnetworkservices",
  ]);
  return stdout
    .split("\n")
    .slice(1) // first line is an explanation
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith("*")); // "*" prefix = disabled service
}

export async function enableSystemProxy(): Promise<void> {
  const { mixedPort } = await getRuntime();
  const services = await listServices();
  for (const svc of services) {
    await execFileAsync("networksetup", [
      "-setwebproxy",
      svc,
      "127.0.0.1",
      String(mixedPort),
    ]);
    await execFileAsync("networksetup", [
      "-setsecurewebproxy",
      svc,
      "127.0.0.1",
      String(mixedPort),
    ]);
    await execFileAsync("networksetup", [
      "-setsocksfirewallproxy",
      svc,
      "127.0.0.1",
      String(mixedPort),
    ]);
  }
}

export async function disableSystemProxy(): Promise<void> {
  const services = await listServices();
  for (const svc of services) {
    await execFileAsync("networksetup", ["-setwebproxystate", svc, "off"]);
    await execFileAsync("networksetup", [
      "-setsecurewebproxystate",
      svc,
      "off",
    ]);
    await execFileAsync("networksetup", [
      "-setsocksfirewallproxystate",
      svc,
      "off",
    ]);
  }
}

export async function isSystemProxyEnabled(): Promise<boolean> {
  const services = await listServices();
  if (services.length === 0) return false;
  // Checking the first active service is enough: we always set all of them together
  const { stdout } = await execFileAsync("networksetup", [
    "-getwebproxy",
    services[0],
  ]);
  return /Enabled:\s*Yes/.test(stdout);
}
