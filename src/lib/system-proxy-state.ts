export interface EffectiveProxyState {
  httpEnabled: boolean;
  httpProxy?: string;
  httpPort?: number;
  httpsEnabled: boolean;
  httpsProxy?: string;
  httpsPort?: number;
  socksEnabled: boolean;
  socksProxy?: string;
  socksPort?: number;
}

function readNumber(stdout: string, key: string): number | undefined {
  const match = stdout.match(new RegExp(`${key}\\s*:\\s*(\\d+)`));
  if (!match) return undefined;
  return Number(match[1]);
}

function readString(stdout: string, key: string): string | undefined {
  const match = stdout.match(new RegExp(`${key}\\s*:\\s*(\\S+)`));
  return match?.[1];
}

export function parseScutilProxy(stdout: string): EffectiveProxyState {
  return {
    httpEnabled: readNumber(stdout, "HTTPEnable") === 1,
    httpProxy: readString(stdout, "HTTPProxy"),
    httpPort: readNumber(stdout, "HTTPPort"),
    httpsEnabled: readNumber(stdout, "HTTPSEnable") === 1,
    httpsProxy: readString(stdout, "HTTPSProxy"),
    httpsPort: readNumber(stdout, "HTTPSPort"),
    socksEnabled: readNumber(stdout, "SOCKSEnable") === 1,
    socksProxy: readString(stdout, "SOCKSProxy"),
    socksPort: readNumber(stdout, "SOCKSPort"),
  };
}

function matchesLocalProxy(
  enabled: boolean,
  proxy: string | undefined,
  port: number | undefined,
  mixedPort: number,
): boolean {
  return enabled && proxy === "127.0.0.1" && port === mixedPort;
}

export function isExpectedSystemProxy(
  state: EffectiveProxyState,
  mixedPort: number,
): boolean {
  return (
    matchesLocalProxy(
      state.httpEnabled,
      state.httpProxy,
      state.httpPort,
      mixedPort,
    ) &&
    matchesLocalProxy(
      state.httpsEnabled,
      state.httpsProxy,
      state.httpsPort,
      mixedPort,
    ) &&
    matchesLocalProxy(
      state.socksEnabled,
      state.socksProxy,
      state.socksPort,
      mixedPort,
    )
  );
}
