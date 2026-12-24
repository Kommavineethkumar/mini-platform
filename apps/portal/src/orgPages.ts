// Organisation pages (D93; PORTAL_API.md § Organisation pages) for Notes: a note the person publishes for everyone in the team
// workspace's organisation to read, and the rows that list those pages on Notes' shelf. The Portal app does the talking
// because it is the one with `portal.api`; Notes asks it and needs no reach to the portal of its own.
//
// Who may ask: only the Notes app acting for the person, with no agent run behind the call (`readsDocuments`, kept.ts), and
// only for the organisation of the call's own context. An agent, another app, an outside caller or the CLI publishes,
// changes and takes down nothing.
//
// Pure apart from the request passed in.
import { looksLikeSecret } from "./approvalCard";
import { KEPT_LIMITS, plain, type KeptItem, type KeptSource } from "./kept";

export const PAGES_SOURCE: KeptSource = { id: "pages", label: "Org pages", icon: "globe" };
/** The portal's `expiresAt` for a page nothing limits (9999-12-31): it stays until it is taken down. */
export const PAGE_NO_EXPIRY = 253_402_214_400_000;
const TITLE_MAX = 200;
const CONTENT_MAX = 512 * 1024;
const PAGE_ID = /^snap_[A-Za-z0-9_-]{1,80}$/;

/** One request to the portal: its status and body, whatever the status. */
export type PortalRequest = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown) => Promise<{ status: number; body: any }>;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const enc = encodeURIComponent;

export interface PublishInput { title: string; content: string; pageId?: string; revision?: number }
export interface Published { pageId: string; revision: number; organisation: string }

export function publishInput(raw: unknown): PublishInput {
  const p = isRecord(raw) ? raw : {};
  const title = typeof p.title === "string" ? p.title.trim() : "";
  const content = typeof p.content === "string" ? p.content : "";
  if (!title || title.length > TITLE_MAX) throw fail("invalid_input", "A page needs a title of at most 200 characters.");
  if (!content.trim()) throw fail("invalid_input", "There is nothing on this note to publish yet.");
  if (content.length > CONTENT_MAX) throw fail("invalid_input", "This note is too long to publish as a page (512 KB at most).");
  if (p.pageId === undefined) return { title, content };
  if (typeof p.pageId !== "string" || !PAGE_ID.test(p.pageId)) throw fail("invalid_input", "That is not a page.");
  if (typeof p.revision !== "number" || !Number.isInteger(p.revision) || p.revision < 1) throw fail("invalid_input", "Say which revision of the page this replaces.");
  return { title, content, pageId: p.pageId, revision: p.revision };
}

export function pageIdInput(raw: unknown): string {
  const id = isRecord(raw) ? raw.pageId : undefined;
  if (typeof id !== "string" || !PAGE_ID.test(id)) throw fail("invalid_input", "That is not a page.");
  return id;
}

/** The portal's refusal in words the person can act on. */
function refusal(r: { status: number; body: any }): Error {
  const code = r.body?.error?.detail?.code, said = r.body?.error?.message;
  if (code === "secrets_detected") return fail("invalid_input", "This note has what looks like a password or key in it, so it was not published. Take it out and publish again.");
  if (code === "page_changed") return fail("conflict", "Someone changed this page since you last published it. Open it in the Portal, then publish again.");
  if (r.status === 404) return fail("not_found", "This page was taken down. Publish the note again to make a new one.");
  if (r.status === 403) return fail("forbidden", "Your role in this organisation cannot publish or change this page.");
  return fail("upstream_error", typeof said === "string" && said ? said : `The portal answered ${r.status}.`);
}

function publishedOf(r: { status: number; body: any }, organisation: string): Published {
  const s = r.body?.snapshot;
  if (!isRecord(s) || typeof s.id !== "string" || typeof s.revision !== "number") {
    // A portal from before pages took the text as an ordinary snapshot kind it does not know, or answered something else.
    throw fail("unsupported", "This organisation's portal does not have pages yet. Its administrator can update it.");
  }
  return { pageId: s.id, revision: s.revision, organisation };
}

/** Publish a page for the whole organisation, or the next revision of one. Nothing about the note but its title and text is sent. */
export async function publishPage(input: PublishInput, org: string, send: PortalRequest): Promise<Published> {
  const base = `orgs/${enc(org)}/snapshots`;
  const { title, content } = input;
  const r = input.pageId
    ? await send("PUT", `${base}/${enc(input.pageId)}`, { title, content, revision: input.revision })
    : await send("POST", base, { kind: "page", title, content });
  if (r.status < 200 || r.status >= 300) {
    const old = !input.pageId && r.status === 400 && /^kind must be one of/.test(String(r.body?.error?.message ?? ""));
    throw old || r.status === 405 ? fail("unsupported", "This organisation's portal does not have pages yet. Its administrator can update it.") : refusal(r);
  }
  return publishedOf(r, org);
}

/** Take a page down. One that is already gone counts as taken down. */
export async function takeDownPage(pageId: string, org: string, send: PortalRequest): Promise<{ ok: true }> {
  const r = await send("DELETE", `orgs/${enc(org)}/snapshots/${enc(pageId)}`);
  if ((r.status >= 200 && r.status < 300) || r.status === 404) return { ok: true };
  throw refusal(r);
}

/** The Portal view's `page` param (a row from Notes, or Notes' own "Open the page"): a page to open in Shared, or none. Untrusted. */
export function pageParam(params: unknown): string | undefined {
  return isRecord(params) && params.section === "shared" && typeof params.page === "string" && PAGE_ID.test(params.page) ? params.page : undefined;
}

/**
 * The pages the person may open, as rows for Notes' shelf, last changed first: those of the whole organisation and of the
 * workspace Notes is in. A row carries the title, who published it and when, never the text; it opens in the Portal.
 */
export function pageRows(raw: unknown, workspace: string | undefined): KeptItem[] {
  const list = isRecord(raw) && Array.isArray(raw.snapshots) ? raw.snapshots : [];
  const rows: KeptItem[] = [];
  for (const s of list) {
    if (!isRecord(s) || s.kind !== "page" || typeof s.id !== "string" || !PAGE_ID.test(s.id)) continue;
    const where = typeof s.workspaceId === "string" && s.workspaceId ? s.workspaceId : undefined;
    if (where && where !== workspace) continue;
    const title = plain(s.title, KEPT_LIMITS.title);
    if (!title || looksLikeSecret(title)) continue;
    const by = isRecord(s.createdBy) ? plain(s.createdBy.name, KEPT_LIMITS.scope) : "";
    const at = typeof s.updatedAt === "number" ? s.updatedAt : typeof s.createdAt === "number" ? s.createdAt : undefined;
    rows.push({
      id: s.id, source: PAGES_SOURCE.id, title, badge: "Page", ...(by ? { scope: by } : {}), ...(at !== undefined ? { updatedAt: at } : {}),
      open: { view: "main", params: { section: "shared", page: s.id } },
    });
  }
  return rows.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || (a.id < b.id ? -1 : 1));
}
