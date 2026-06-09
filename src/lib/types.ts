export interface RuntimeConfig {
  mixedPort: number;
  controllerPort: number;
  secret: string;
}

export interface Subscription {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

/**
 * A user-defined proxy group over hand-picked nodes.
 * - url-test: automatically use the fastest of the picked nodes
 * - fallback: try the picked nodes in order, first alive wins
 * - provider: partition picked nodes by source subscription; use the
 *   preferred provider's nodes (fastest within) while alive, then the rest
 */
export interface CustomGroup {
  id: string;
  name: string;
  /** Node names in pick order (the order is the priority for fallback). */
  nodes: string[];
  strategy: "url-test" | "fallback" | "provider";
  /** Subscription whose nodes are tried first (provider strategy only). */
  preferredSubscriptionId?: string;
}

export interface Store {
  runtime: RuntimeConfig;
  subscriptions: Subscription[];
  customGroups: CustomGroup[];
  /** User-defined Clash rules, each a full rule string (e.g. "DOMAIN-SUFFIX,example.com,DIRECT"). */
  customRules: string[];
}

/** A node or group as returned by GET /proxies */
export interface ProxyInfo {
  name: string;
  type: string;
  now?: string; // current selection (groups only)
  all?: string[]; // member names (groups only)
  history: { time: string; delay: number }[];
  udp?: boolean;
  hidden?: boolean; // groups generated as fallback-chain internals
}

export interface ProviderInfo {
  name: string;
  vehicleType: string; // HTTP / File / Compatible
  proxies: { name: string }[];
  updatedAt?: string;
}

export type SetupStage =
  | "need-binary"
  | "need-subscription"
  | "need-start"
  | "ready";

export interface HealthState {
  binaryInstalled: boolean;
  hasSubscriptions: boolean;
  configExists: boolean;
  launchdLoaded: boolean;
  apiReachable: boolean;
  systemProxyOn: boolean;
  portConflict: boolean;
  stage: SetupStage;
}
