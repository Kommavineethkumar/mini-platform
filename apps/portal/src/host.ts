// Thin layer over @mini/sdk: boot, direct host calls (status, publish) and error wording.
import { mini, MiniApiError } from "@mini/sdk";
import type { InitInfo } from "@mini/sdk";
import type { Context } from "@mini/types";

export { mini };
let init: InitInfo | null = null;

/** Handshake with the shell. Outside the shell (opened in a tab) it falls back to ?host=&token=&account=&org=&workspace= for development. */
export async function boot(): Promise<InitInfo> {
  const q = new URLSearchParams(location.search);
  const host = q.get("host")?.replace(/\/+$/, "");
  const token = q.get("token");
  if (window.parent === window && host && token) {
    const context = { account: q.get("account") ?? undefined, org: q.get("org") ?? undefined, workspace: q.get("workspace") ?? "acct/ws", project: q.get("project") ?? undefined };
    init = await mini.ready({ standalone: { hostUrl: host, token, context, view: { id: q.get("view") ?? "main", instance: "dev", slot: "full-page" }, theme: q.get("theme") === "dark" ? "dark" : "light" } });
    document.documentElement.classList.toggle("dark", init.theme === "dark");
  } else {
    init = await mini.ready();
  }
  return init;
}

/** A failure from the portal or the host, with wording for people. */
export class PortalError extends Error {
  code: string;
  status: number;
  /** Structured facts from the portal (for example which columns still hold tasks). */
  detail?: unknown;
  constructor(code: string, message: string, status = 0, detail?: unknown) {
    super(message);
    this.name = "PortalError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

/** Transport failures arrive worded for developers ("io: Connection refused (os error 61)"). */
const TRANSPORT_FAILURE = /could not reach|connection (refused|reset|closed|aborted)|os error|timed? ?out|econn(refused|reset)|failed to fetch|dns error/i;
export const NOT_REACHED = "Mini cannot reach the portal right now. Check your connection and try again.";

/** A message fit to show a person: transport noise becomes a next step, anything else is kept. */
export function plainText(message: string): string {
  const m = (message ?? "").trim();
  if (TRANSPORT_FAILURE.test(m)) return NOT_REACHED;
  return m || "Something went wrong. Try again.";
}

/** The same for a caught value of unknown shape. */
export const plainError = (e: unknown): string => toPortalError(e).message;

export function toPortalError(e: unknown): PortalError {
  if (e instanceof PortalError) return e;
  const code = (e as any)?.code ?? "internal";
  const status = (e as any)?.status ?? 0;
  const raw = String((e as any)?.message ?? e ?? "");
  return new PortalError(String(code), explain(String(code), raw), status, (e as any)?.detail);
}

/** What the portal says with an id or a field's name in it, when somebody left while they were being picked. */
const LEFT_MEANWHILE: [RegExp, string][] = [
  [/^\S+ is not an active member of the organisation\.$/, "They are not in the organisation any more."],
  [/^transferTo must be an active member/, "Whoever was to take over is not in the organisation any more. Choose somebody else."],
];

/** Plain-words reason for an error code. Server messages are kept when they say something useful. */
export function explain(code: string, message: string): string {
  const m = message.trim();
  if (TRANSPORT_FAILURE.test(m)) return NOT_REACHED;
  const left = LEFT_MEANWHILE.find(([said]) => said.test(m));
  if (left) return left[1];
  const generic = !m || /^(forbidden|unauthenticated|not found|bad request|internal server error|http \d+)$/i.test(m);
  switch (code) {
    case "forbidden":
      return generic ? "You do not have permission to do that. Ask an organisation admin." : m.startsWith("You") ? m : `Not allowed: ${m.charAt(0).toLowerCase()}${m.slice(1)}`;
    case "unauthenticated":
      return "Your sign-in to this portal has expired. Sign in again under Settings › Accounts.";
    case "capability_not_granted":
    case "capability_not_declared":
      return "This app is not allowed to call the portal. Reinstall Portal or grant it access to the portal API.";
    case "network_error":
    case "upstream_error":
      return generic ? "The portal could not be reached. Check your connection and try again." : m;
    case "not_found":
      return generic ? "That item no longer exists. It may have been deleted." : m;
    case "conflict":
      return generic ? "That conflicts with something that already exists." : m;
    case "timeout":
      return "The portal took too long to answer. Try again.";
    default:
      return m || "Something went wrong. Try again.";
  }
}

/** True when the portal says this person's sign-in is gone: the code, the status or the portal's own wording. */
export function isSessionEnded(e: unknown): boolean {
  const x = e as { code?: unknown; status?: unknown; message?: unknown } | null | undefined;
  const code = String(x?.code ?? "");
  return code === "unauthenticated" || code === "unauthorized" || x?.status === 401 || /sign in again|session is missing or expired/i.test(String(x?.message ?? ""));
}

export const isForbidden = (e: unknown) => toPortalError(e).code === "forbidden";

// ---------------------------------------------------------------- direct host calls

/** A too-large upload (413) is the person's file, not a fault in Mini; the SDK has no code of its own for it. */
const withUploadLimit = (e: unknown): unknown =>
  e instanceof MiniApiError && e.status === 413 && e.code === "internal" ? new MiniApiError("invalid_input", e.message, 413, e.detail) : e;

/**
 * Call the host with the app token. Through `mini.request` whenever the SDK talks to the same host (a `FormData` body goes
 * as multipart there too); the direct `fetch` is only for a Portal pointed at another host than the SDK's.
 */
async function hostRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!init) throw new PortalError("not_ready", "Portal is still starting.");
  if (typeof mini.request === "function" && mini.hostUrl === init.hostUrl) {
    try { return await mini.request<T>(method, path, body); }
    catch (e) { throw toPortalError(withUploadLimit(e)); }
  }
  const form = typeof FormData !== "undefined" && body instanceof FormData;
  let r: Response;
  try {
    r = await fetch(`${init.hostUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${init.token}`, ...(body !== undefined && !form ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    });
  } catch {
    throw new PortalError("network_error", "Could not reach Mini on this computer.");
  }
  const text = await r.text();
  let data: any = null;
  if (text) { try { data = JSON.parse(text); } catch { data = text; } }
  if (!r.ok) {
    const err = data && typeof data === "object" ? data.error : null;
    const code = err?.code ?? (r.status === 403 ? "forbidden" : r.status === 404 ? "not_found" : r.status === 413 ? "invalid_input" : "internal");
    throw toPortalError(new MiniApiError(code, String(err?.message ?? r.statusText), r.status));
  }
  return data as T;
}

export interface HostStatus { version?: string; role?: string; portals?: { id: string; url: string; status?: string }[] }
export const hostStatus = () => hostRequest<HostStatus>("GET", "/api/v1/status");

/** The apps in a workspace or project: what each is called there and whether it is on. */
export function appsAt(c: Context): Promise<unknown> {
  const q = new URLSearchParams({ workspace: c.workspace, ...(c.account ? { account: c.account } : {}), ...(c.org ? { org: c.org } : {}), ...(c.project ? { project: c.project } : {}) });
  return hostRequest<unknown>("GET", `/api/v1/apps?${q}`);
}

export interface PublishResult { status?: string; listing?: any; package?: any; [k: string]: unknown }
/** Publish a .minipkg that lives on this computer through the host (docs/HOST_API.md POST /api/v1/packages/publish). */
export const publishPackage = (body: { path: string; account: string; scope: { kind: string; id?: string }; availability?: string }) =>
  hostRequest<PublishResult>("POST", "/api/v1/packages/publish", body);

/** Upload a .minipkg picked in the browser through the host's portal proxy (portal `POST /packages`, multipart). */
export async function uploadPackage(account: string, file: File, o: { scopeKind: string; scopeId?: string; availability?: string }): Promise<PublishResult> {
  const form = new FormData();
  form.append("scopeKind", o.scopeKind);
  if (o.scopeId) form.append("scopeId", o.scopeId);
  if (o.availability) form.append("availability", o.availability);
  form.append("file", file, file.name);
  return hostRequest<PublishResult>("POST", `/api/v1/portal/${encodeURIComponent(account)}/packages`, form);
}
