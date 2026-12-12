// Kin in the Highlights rail (Labs, core setting `labs.kin`; design hub sidebar.html#kin, "Kin crosses apps"). The rail says
// where a page came from; the shell also knows which Agent chat found the page and which note cites it, and the Browser cannot
// read other apps' sidebar rows. So the shell tells every Browser frame, for the tab in front of its pane, a
// `labs.kin.page {tabId, rows}` command (ui/shell/src/frame/kinBrowser.ts): each row is a token the shell made up, "found" or
// "cites", and the chat's or note's title. `{rows: []}` says there is nothing (the lab went off, or another page is in front).
//
// Kept in memory only: never in `storage.kv`, never added to Notes, copies or the Agent hand-off. A press on a line posts
// `kin.open {tabId, ref}` and the shell opens that chat or note as pressing its sidebar row does, after checking it again.
import { signal } from "@preact/signals";
import { postShell } from "./shell";

/** The command the shell sends (the same name as `KIN_PAGE_COMMAND` in ui/shell/src/frame/kinBrowser.ts). */
export const KIN_PAGE_COMMAND = "labs.kin.page";
/** The message a press posts (ui/shell/src/state/bridgeMsg.ts `kin.open`). */
export const KIN_OPEN = "kin.open";
/** Lines per relation the rail shows, at most (the shell sends no more). */
export const KIN_PAGE_MAX = 3;
const TITLE_MAX = 120;

export type KinPageRel = "found" | "cites";
export interface KinPageRow { ref: string; rel: KinPageRel; title: string }
/** What the shell said about the tab in front of this pane. */
export interface KinPageState { tabId: string | null; rows: KinPageRow[] }

const EMPTY: KinPageState = { tabId: null, rows: [] };
/** The lines for the tab in front, as the shell last said them. */
export const kinPage = signal<KinPageState>(EMPTY);

/** A control character (C0 or DEL). */
const isControl = (ch: string): boolean => { const c = ch.charCodeAt(0); return c < 0x20 || c === 0x7f; };
const token = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 200 && ![...v].some(isControl);
const titleOf = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = Array.from(v, (ch) => (isControl(ch) ? " " : ch)).join("").replace(/\s+/g, " ").trim();
  return s ? (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1)}…` : s) : null;
};

/** The shell's word, checked: a malformed row is dropped, and anything without a tab says there is nothing. Pure. */
export function parseKinPage(args: unknown): KinPageState {
  const a = args as { tabId?: unknown; rows?: unknown } | null | undefined;
  if (!a || typeof a !== "object" || !token(a.tabId) || !Array.isArray(a.rows)) return EMPTY;
  const rows: KinPageRow[] = [];
  const count = { found: 0, cites: 0 };
  const refs = new Set<string>();
  for (const r of a.rows.slice(0, 20)) {
    const x = r as { ref?: unknown; rel?: unknown; title?: unknown } | null;
    if (!x || typeof x !== "object" || !token(x.ref) || refs.has(x.ref) || (x.rel !== "found" && x.rel !== "cites")) continue;
    const title = titleOf(x.title);
    if (!title || count[x.rel] >= KIN_PAGE_MAX) continue;
    count[x.rel]++;
    refs.add(x.ref);
    rows.push({ ref: x.ref, rel: x.rel, title });
  }
  return rows.length ? { tabId: a.tabId, rows } : EMPTY;
}

/** Listen for the shell's lines. Returns the unsubscribe. Safe to call before the handshake. */
export function watchKinPage(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd?.name !== KIN_PAGE_COMMAND) return;
    kinPage.value = parseKinPage(cmd.args);
  });
}

/** The lines for `tabId`, or none when the shell spoke of another tab. */
export const kinPageFor = (tabId: string | null | undefined): KinPageRow[] => {
  const k = kinPage.value;
  return tabId && k.tabId === tabId ? k.rows : [];
};

/** A press on a line: the shell opens that chat or note. Nothing for a token the shell did not give for this tab. */
export function openKin(tabId: string, ref: string, post: (msg: Record<string, unknown>) => void = postShell): boolean {
  const k = kinPage.peek();
  if (k.tabId !== tabId || !k.rows.some((r) => r.ref === ref)) return false;
  post({ type: KIN_OPEN, tabId, ref });
  return true;
}
