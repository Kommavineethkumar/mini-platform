export interface RelayConfig {
  mode: "quick" | "named";
  autoStart: boolean;
  preventSleep: boolean;
  publicHostname: string;
  dnsEnabled: boolean;
  dnsProtocol: "auto" | "udp" | "tcp" | "doh" | "http3";
  dnsIpv6?: boolean;
  tunnelProtocol: "auto" | "quic" | "http2";
  originPort?: number;
}

export interface RelaySnapshot {
  config: RelayConfig;
  status: {
    state: "stopped" | "starting" | "running" | "error";
    url: string | null;
    error: string | null;
    logs: string[];
    tokenConfigured: boolean;
    keepAwakeActive: boolean;
    keepAwakeError: string | null;
    originPort?: number | null;
    sessions?: number;
  };
  capabilities: {
    cloudflaredAvailable: boolean;
    keepAwakeSupported: boolean;
    dnsProtocols: string[];
    tunnelProtocols: string[];
    reason?: string;
  };
}

export interface RelayTest {
  ok: boolean;
  protocol: string;
  addresses: string[];
  elapsedMs: number;
  systemDnsUntouched: true;
  error?: string;
}
export interface RelayWarpTest {
  endpoint: string;
  serverName: string;
  scope: "endpointConnectivityOnly";
  authenticatedTunnel: false;
  cloudflaredRouted: false;
  attempts: {
    protocol: "https" | "quic";
    transportReachable: boolean;
    elapsedMs: number;
    httpStatus: number | null;
    error: string | null;
  }[];
}

export type RelayScope = "full" | "read-only";
export interface RelayPair { token: string; url: string; expiresAt: number; scope: RelayScope }
export interface RelaySession {
  id: string;
  label: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  scope: RelayScope;
}

/** Keep the browser's fragment intact; native clients receive the same one-time grant. */
export function nativePairUrl(pair: RelayPair): string {
  return `mini://pair?${new URLSearchParams({ url: pair.url, token: pair.token, expiresAt: String(pair.expiresAt), scope: pair.scope })}`;
}

export function pairBundle(pair: RelayPair): string {
  return JSON.stringify({ url: pair.url, token: pair.token, expiresAt: pair.expiresAt, scope: pair.scope }, null, 2);
}

export const DNS_OPTIONS: { value: RelayConfig["dnsProtocol"]; label: string }[] = [
  { value: "auto", label: "Automatic" }, { value: "udp", label: "UDP" }, { value: "tcp", label: "TCP" },
  { value: "doh", label: "DNS over HTTPS" }, { value: "http3", label: "DNS over HTTP/3" },
];
export const TUNNEL_OPTIONS: { value: RelayConfig["tunnelProtocol"]; label: string }[] = [
  { value: "auto", label: "Automatic" }, { value: "quic", label: "QUIC" }, { value: "http2", label: "HTTP/2" },
];

/** Empty means keep the stored token. Never copy a token from a read response into a draft. */
export function relayBody(config: RelayConfig, tunnelToken: string): RelayConfig & { tunnelToken?: string } {
  return { ...config, publicHostname: config.publicHostname.trim(), ...(config.mode === "named" && tunnelToken.trim() ? { tunnelToken: tunnelToken.trim() } : {}) };
}

export function validateRelay(config: RelayConfig, token: string, tokenConfigured: boolean): string | undefined {
  if (config.mode !== "named") return;
  const host = config.publicHostname.trim();
  if (!host || host.length > 253 || !host.includes(".") || !host.split(".").every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) {
    return "Enter a public hostname, such as mini.example.com, without https:// or a path.";
  }
  if (!token.trim() && !tokenConfigured) return "Enter the Cloudflare tunnel token for this named tunnel.";
}
