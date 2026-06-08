import { CONFIG_PATH } from "./paths";
import { getPrefs } from "./preferences";
import { getRuntime } from "./store";
import { ProviderInfo, ProxyInfo, RuntimeConfig } from "./types";

const DELAY_TIMEOUT = 5000;
const REQUEST_TIMEOUT = 5000; // default ceiling so a half-dead core can't hang the UI
const PING_TIMEOUT = 2000;

export class CoreApi {
  private base: string;
  private headers: Record<string, string>;

  constructor(rt: RuntimeConfig) {
    this.base = `http://127.0.0.1:${rt.controllerPort}`;
    this.headers = {
      Authorization: `Bearer ${rt.secret}`,
      "Content-Type": "application/json",
    };
  }

  private async request<T>(
    method: string,
    path: string,
    body?: object,
    timeoutMs = REQUEST_TIMEOUT,
  ): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: this.headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Core API ${method} ${path} → ${res.status} ${text}`);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  version(): Promise<{ version: string }> {
    return this.request("GET", "/version");
  }

  async ping(): Promise<boolean> {
    try {
      await this.request("GET", "/version", undefined, PING_TIMEOUT);
      return true;
    } catch {
      return false;
    }
  }

  async proxies(): Promise<Record<string, ProxyInfo>> {
    const res = await this.request<{ proxies: Record<string, ProxyInfo> }>(
      "GET",
      "/proxies",
    );
    return res.proxies;
  }

  select(group: string, name: string): Promise<void> {
    return this.request("PUT", `/proxies/${encodeURIComponent(group)}`, {
      name,
    });
  }

  /** Test all nodes of a group; returns name → delay (ms). Timed-out nodes are omitted. */
  groupDelay(group: string): Promise<Record<string, number>> {
    const qs = `url=${encodeURIComponent(getPrefs().latencyTestUrl)}&timeout=${DELAY_TIMEOUT}`;
    // The core probes every node before answering, so allow more than DELAY_TIMEOUT.
    return this.request(
      "GET",
      `/group/${encodeURIComponent(group)}/delay?${qs}`,
      undefined,
      DELAY_TIMEOUT + 3000,
    );
  }

  reload(): Promise<void> {
    return this.request("PUT", "/configs?force=true", { path: CONFIG_PATH });
  }

  configs(): Promise<{ mode: string; "mixed-port": number }> {
    return this.request("GET", "/configs");
  }

  /** Switch outbound mode at runtime (rule / global / direct). */
  setMode(mode: "rule" | "global" | "direct"): Promise<void> {
    return this.request("PATCH", "/configs", { mode });
  }

  async providers(): Promise<Record<string, ProviderInfo>> {
    const res = await this.request<{ providers: Record<string, ProviderInfo> }>(
      "GET",
      "/providers/proxies",
    );
    return res.providers;
  }

  updateProvider(name: string): Promise<void> {
    return this.request(
      "PUT",
      `/providers/proxies/${encodeURIComponent(name)}`,
    );
  }
}

export async function getApi(): Promise<CoreApi> {
  return new CoreApi(await getRuntime());
}

/** Poll until the core answers its API, or give up after `timeoutMs`. */
export async function waitForCore(timeoutMs = 12000): Promise<boolean> {
  const api = await getApi();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await api.ping()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
