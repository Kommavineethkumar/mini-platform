export interface RelayConfig {
  mode: "quick" | "named" | "direct";
  /** Direct mode: the https address the person's own reverse proxy serves. */
  publicUrl?: string;
  /** Direct mode: id of the connected account that signs in; empty means the only connected account. */
  signInAccount?: string;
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
export interface RelayPair { token: string; url: string; expiresAt: number; scope: RelayScope; remember?: boolean }
export interface RelaySession {
  id: string;
  label: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  scope: RelayScope;
  /** Opened by a remembered device: signing it out also forgets the device. */
  remembered?: boolean;
}

/** A device allowed to reconnect without a new pairing code. The host keeps only a hash of its key. */
export interface RelayDevice {
  id: string;
  label: string;
  scope: RelayScope;
  createdAt: number;
  lastUsedAt: number;
  expiresAt: number;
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
  // The host replaces the whole config on save, so tunnel settings go back unchanged in every mode.
  const direct = config.mode === "direct" ? { publicUrl: (config.publicUrl ?? "").trim(), signInAccount: (config.signInAccount ?? "").trim() } : {};
  return { ...config, ...direct, publicHostname: config.publicHostname.trim(), ...(config.mode === "named" && tunnelToken.trim() ? { tunnelToken: tunnelToken.trim() } : {}) };
}

export interface TunnelGates {
  /** Why the tunnel client cannot start, or null. */
  cloudflared: string | null;
  /** Why the chosen transport is unusable, or null. */
  transport: string | null;
}

/** Tunnel prerequisites. Direct mode runs no tunnel, so cloudflared and tunnel transports never gate it. */
export function tunnelGates(config: Pick<RelayConfig, "mode" | "dnsEnabled" | "dnsProtocol" | "tunnelProtocol">, capabilities: Pick<RelaySnapshot["capabilities"], "cloudflaredAvailable" | "reason" | "dnsProtocols" | "tunnelProtocols">): TunnelGates {
  if (config.mode === "direct") return { cloudflared: null, transport: null };
  const unsupported = (config.dnsEnabled && !capabilities.dnsProtocols.includes(config.dnsProtocol)) || !capabilities.tunnelProtocols.includes(config.tunnelProtocol);
  return {
    cloudflared: capabilities.cloudflaredAvailable ? null : capabilities.reason || "cloudflared is not available. Install Cloudflare Tunnel on this computer, then refresh.",
    transport: unsupported ? "The selected transport is unavailable on this host. Choose a supported transport before saving or starting." : null,
  };
}

export interface AccountChoice { id: string; portalUrl?: string; user?: { email?: string } }

/** Picker options. A saved account that is not in the list stays visible, so the picker never shows a different choice than the one saved. */
export function accountOptions(accounts: AccountChoice[], saved: string): { value: string; label: string }[] {
  const options = [{ value: "", label: "The only connected account" }, ...accounts.map((a) => ({ value: a.id, label: a.user?.email ?? a.portalUrl ?? a.id }))];
  if (saved && !accounts.some((a) => a.id === saved)) options.push({ value: saved, label: `${saved} (not connected)` });
  return options;
}

const DIRECT_URL = /^https:\/\/(?:[^\s/:@#?[\]]+|\[[\da-f:.]+\])(?::(\d+))?\/?$/i;

/** Mirrors the host's `direct_origin`: https only, a host, an optional port, no path, query, fragment or login. */
function validateDirectUrl(value: string): string | undefined {
  const match = DIRECT_URL.exec(value.trim());
  const port = match?.[1];
  if (!match || (port !== undefined && (Number(port) < 1 || Number(port) > 65535))) {
    return "Enter the public address as https://host or https://host:port, with no path, query, fragment or login.";
  }
}

export function validateRelay(config: RelayConfig, token: string, tokenConfigured: boolean): string | undefined {
  if (config.mode === "direct") return validateDirectUrl(config.publicUrl ?? "");
  if (config.mode !== "named") return;
  const host = config.publicHostname.trim();
  if (!host || host.length > 253 || !host.includes(".") || !host.split(".").every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) {
    return "Enter a public hostname, such as mini.example.com, without https:// or a path.";
  }
  if (!token.trim() && !tokenConfigured) return "Enter the Cloudflare tunnel token for this named tunnel.";
}

/** The persistent link: one bookmark that finds this computer after a Quick Tunnel changes address. */
export interface RelayLink {
  enabled: boolean;
  /** Present only while enabled. It is the decryption key for the registry record, so it is shown only in this trusted shell. */
  link: string | null;
  state: "off" | "idle" | "publishing" | "published" | "error";
  error: string | null;
}

export function linkStatus(link: Pick<RelayLink, "state">, relayRunning: boolean): { label: string; kind: "ok" | "danger" | "neutral" } {
  switch (link.state) {
    case "published": return { label: "Live", kind: "ok" };
    case "publishing": return { label: "Updating…", kind: "neutral" };
    case "error": return { label: "Not reachable", kind: "danger" };
    case "idle": return { label: relayRunning ? "Waiting for the tunnel" : "Starts with Relay", kind: "neutral" };
    default: return { label: "Off", kind: "neutral" };
  }
}
