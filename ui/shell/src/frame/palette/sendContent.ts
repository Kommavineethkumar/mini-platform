// "Send to…" on a launcher row: what the row holds, read from its own app, as an intent another app can take (CONTRACT § 3.8).
// No DOM and nothing shown: `frame/palette/sendTo.ts` puts it in the Actions menu and hands the result to the chooser.
//
// Content is read only when the person asks to send it, only through read-only actions of the app the row came from, and only in
// the workspace the row was found in. Private things never leave: the Browser lists no private tab and keeps no history of one, a
// bookmark made in a private tab is told apart by asking for what the Browser shares with other apps, and the Agent refuses to
// read a private chat. When any of that cannot be checked, nothing is sent.
import type { ActionInfo, Context, IntentBack, InvokeRequest, InvokeResponse } from "@mini/types";
import { hitTarget, type CrossHit, type CrossKind } from "../../state/crossSearch";
import { TEAM_PAGES, stillShared } from "../../state/teamPageHits";
import { EVENTS_LIST } from "../../state/crossSources";
import { dateWords } from "../../state/dateWords";
import type { PaletteItem } from "../../state/rank";
import type { ClipboardEntry } from "../../state/desktopBridge";
import { selectionUrl, type BarSelection } from "./barRows";
import { shortAddress } from "./plainWords";
import { textToSend } from "./textToolRows";

/** Free in the launcher. Outside it, away from a Mac, it groups the picked tabs, which means nothing while the launcher has the keyboard. */
export const SEND_TO_KEY = "Mod+Shift+S";

/** What "Send to…" sends for a row: something an app holds, or words the person typed, copied or selected. */
export type SendSource =
  | { kind: "hit"; hit: CrossHit }
  | { kind: "words"; text: string; /** The row's label in the Actions menu. */ label: string; /** What the chooser says after "From". */ from: string; /** The app the words were selected in. */ appId?: string };

/** The read-only action each kind of row is read with. */
const READS: Partial<Record<CrossKind, string>> = {
  tab: "browser.tabs.list.v1", bookmark: "browser.kept.about.v1", teampage: TEAM_PAGES, history: "browser.history.search.v1",
  note: "notes.get.v1", file: "files.read.v1", recent: "editor.read.v1", chat: "agent.conversations.read.v1", task: "teamboard.tasks.list.v1", event: EVENTS_LIST,
};

type Reader = Pick<ActionInfo, "id" | "appId" | "sideEffect">;
const canRead = (actions: readonly Reader[], appId: string, id: string | undefined) => !!id && actions.some((a) => a.id === id && a.appId === appId && a.sideEffect === "none");

/** Rows that are about the words in the field: saving them, asking with them, looking them up. */
const TYPED_ROWS: ReadonlySet<string> = new Set(["verb:note", "verb:task", "agent:ask", "web:search", "web:address"]);

/** What `it` can send, or null for a row with nothing to send (an app, a command, a setting, a bot). */
export function sendSource(it: PaletteItem | undefined, words: { typed: string; selection: BarSelection | null }, actions: readonly Reader[]): SendSource | null {
  if (!it) return null;
  if (it.kind in READS) {
    const hit = it.data as CrossHit | undefined;
    // An event that is only for the person stays with them.
    if (hit?.kind === "event" && hit.facts?.private) return null;
    return hit?.appId && canRead(actions, hit.appId, READS[hit.kind]) ? { kind: "hit", hit } : null;
  }
  if (it.kind === "clipboard") {
    const text = (it.data as ClipboardEntry | undefined)?.text ?? "";
    return text.trim() ? { kind: "words", text, label: "Send to…", from: "your clipboard" } : null;
  }
  const made = textToSend(it);
  if (made) return { kind: "words", label: "Send the result to…", ...made };
  const sel = words.selection;
  if (it.id.startsWith("sel:")) return sel?.text.trim() ? { kind: "words", text: sel.text, label: "Send the selected text to…", from: sel.from, ...(sel.appId ? { appId: sel.appId } : {}) } : null;
  const typed = words.typed.trim();
  return typed && (it.kind === "typed" || TYPED_ROWS.has(it.id)) ? { kind: "words", text: typed, label: "Send what you typed to…", from: "the command bar" } : null;
}

// ---------------------------------------------------------------- reading it

export interface Sending { intent: "share.url" | "share.text"; data: Record<string, string | IntentBack> }
export type Gathered = ({ ok: true } & Sending) | { ok: false; message: string };

export interface GatherDeps {
  actions: readonly Reader[];
  invoke: (r: InvokeRequest) => Promise<InvokeResponse>;
  /** The workspace in front now (read again once the app has answered). */
  context: () => Context | undefined;
  timeoutMs?: number;
}

/** A file up to this size goes as its text; a bigger one, a picture or a PDF goes as its path. */
export const FILE_TEXT_MAX = 100_000;
/** The host's own limits for these intents (crates/mini-host/src/intents.rs `validate_data`), in bytes. */
const TITLE_MAX = 500, URL_MAX = 8192, TEXT_MAX = 1024 * 1024;
const TOO_LONG = "That is too long to send to another app.";

const bytes = (s: string) => new TextEncoder().encode(s).length;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const no = (message: string): Gathered => ({ ok: false, message });

/** One line, cut to what the host takes as a title. */
function titled(s: string): string {
  let t = s.replace(/\s+/g, " ").trim();
  while (bytes(t) > TITLE_MAX) t = [...t].slice(0, -Math.max(1, Math.ceil((bytes(t) - TITLE_MAX) / 4))).join("");
  return t;
}

/** A page as `share.url`: its address and a title (the site's when it has none, since a board task needs one). Web pages only. */
export function pageData(url: string, title: string): Gathered {
  const address = selectionUrl(url);
  if (!address) return no("Only a web page can be sent to another app.");
  if (bytes(address) > URL_MAX) return no(TOO_LONG);
  return { ok: true, intent: "share.url", data: { url: address, title: titled(title) || shortAddress(address).slice(0, 80) } };
}

function textData(text: string, title = ""): Gathered {
  if (!text.trim()) return title.trim() ? textData(title) : no("There is nothing in it to send.");
  if (bytes(text) > TEXT_MAX) return no(TOO_LONG);
  const t = titled(title);
  return { ok: true, intent: "share.text", data: { ...(t ? { title: t } : {}), text } };
}

/** Typed, copied or selected words: a page when they are exactly one web address, else text. */
export const wordsData = (text: string): Gathered => (selectionUrl(text) ? pageData(text, "") : textData(text));

/** The text of a file preview (`files.read.v1`), or null for one that is not text or was cut. */
function previewText(preview: unknown): string | null {
  const p = preview as { kind?: unknown; content?: unknown; source?: unknown } | null;
  switch (p?.kind) {
    case "text": case "code": case "markdown": return typeof p.content === "string" ? p.content : null;
    case "json": case "html": case "csv": return typeof p.source === "string" ? p.source : null;
    default: return null;
  }
}

/** Read what `h` holds from its own app. Fails closed, with a sentence that says why. */
export async function gatherHit(h: CrossHit, deps: GatherDeps): Promise<Gathered> {
  const ctx = deps.context();
  const ws = ctx?.workspace ?? "";
  if (h.workspace !== undefined && h.workspace !== ws) return no("That result is from another workspace. Search again here.");
  const ask = async (id: string, input: Record<string, unknown>): Promise<unknown> => {
    if (!canRead(deps.actions, h.appId, id)) throw new Error("Its app cannot be read right now.");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Its app is taking too long. Try again.")), deps.timeoutMs ?? 8000); });
    try {
      const r = await Promise.race([deps.invoke({ action: id, input, ...(ctx ? { context: ctx } : {}) }), late]);
      if (r.status !== "ok") throw new Error((r as { error?: { message?: string } }).error?.message ?? "Its app did not answer.");
      return r.output;
    } finally { clearTimeout(timer); }
  };
  let out: Gathered;
  try { out = await read(h, ask, ws); }
  catch (e) { const why = (e as { message?: unknown })?.message; return no(`Mini could not send “${titled(h.title)}”. ${typeof why === "string" && why ? why : "Its app did not answer."}`); }
  if ((deps.context()?.workspace ?? "") !== ws) return no("The workspace changed before that was sent. Search again here.");
  const back = out.ok ? wayBack(h) : null;
  return out.ok && back ? { ...out, data: { ...out.data, back } } : out;
}

/** What opens the row again in its own app (CONTRACT § 3.8, `back`), as choosing the row does: for a thing with an id of its own there. */
function wayBack(h: CrossHit): IntentBack | null {
  const to = h.ref && (h.kind === "note" || h.kind === "task" || h.kind === "chat" || h.kind === "event") ? hitTarget(h, () => false) : null;
  return to ? { view: "main", params: to.params } : null;
}

const daySaid = dateWords({ weekday: "long", day: "numeric", month: "long", year: "numeric" }), clockSaid = dateWords({ hour: "numeric", minute: "2-digit" }, true);
/** "Friday 25 December 2026, 09:30 to 10:00". */
function eventWhen(start: string, end: string): string {
  const from = Date.parse(start), to = Date.parse(end);
  if (!Number.isFinite(from)) return "";
  const until = !(to > from) ? "" : daySaid(to) === daySaid(from) ? ` to ${clockSaid(to)}` : ` to ${daySaid(to)}, ${clockSaid(to)}`;
  return `${daySaid(from)}, ${clockSaid(from)}${until}`;
}

async function read(h: CrossHit, ask: (id: string, input: Record<string, unknown>) => Promise<unknown>, ws: string): Promise<Gathered> {
  const ref = h.ref ?? "";
  const id = READS[h.kind] ?? "";
  switch (h.kind) {
    case "tab": {
      // Read again: the tab may show another page by now, or be gone. A private one is never listed; one marked so is refused too.
      const t = list((await ask(id, {}) as { tabs?: unknown } | null)?.tabs).find((x) => x.id === ref && x.private !== true);
      return t ? pageData(str(t.url), str(t.title)) : no(`“${titled(h.title)}” is no longer open, so it was not sent.`);
    }
    case "bookmark": {
      // The person's own bookmark list also holds the ones made in a private tab, unmarked. This action, which answers what other
      // apps may see, never does: a bookmark it does not name stays here.
      const page = list((await ask(id, { subject: { kind: "page", url: h.url ?? "" }, limit: 50 }) as { sections?: unknown } | null)?.sections).find((s) => s.id === "bookmark");
      const mine = h.id.slice(`bookmark:${h.appId}:`.length);
      return list(page?.items).some((x) => x.id === mine) ? pageData(h.url ?? "", h.title) : no("The Browser does not share that bookmark with other apps. It may be from a private tab.");
    }
    // Read again: whoever shared it may have taken it back.
    case "teampage": return stillShared(await ask(id, {}), h.url ?? "") ? pageData(h.url ?? "", h.title) : no(`“${titled(h.title)}” is no longer on the team’s list, so it was not sent.`);
    // Private tabs are never recorded in the history.
    case "history": return pageData(h.url ?? "", h.title);
    case "note": {
      const n = (await ask(id, { id: ref, ...(ws ? { expectedWorkspace: ws } : {}) }) as { note?: { title?: unknown; text?: unknown } } | null)?.note;
      if (!n) return no("That note is no longer there.");
      return textData(str(n.text), str(n.title));
    }
    case "file": {
      const r = await ask(id, { path: ref, maxBytes: FILE_TEXT_MAX, trackRecent: false, source: true }) as { preview?: unknown } | null;
      const text = previewText(r?.preview);
      return textData(text?.trim() ? text : ref, h.title);
    }
    case "recent": {
      // The Editor refuses a file that is too big or is not text: its path goes instead, and the chooser shows that.
      const text = await ask(id, { path: ref, maxBytes: FILE_TEXT_MAX }).then((r) => str((r as { content?: unknown } | null)?.content), () => "");
      return textData(text.trim() && !text.includes("\0") ? text : ref, h.title);
    }
    case "chat": {
      const turns = list((await ask(id, { id: ref, turns: true }) as { turns?: unknown } | null)?.turns);
      const answer = str(turns.filter((t) => t.who === "mini" && str(t.text).trim()).at(-1)?.text);
      return answer ? textData(answer, h.title) : no("That chat has no answer to send yet.");
    }
    case "task": {
      const t = list((await ask(id, { query: h.title, limit: 200 }) as { tasks?: unknown } | null)?.tasks).find((x) => x.id === ref);
      if (!t) return no("That task is no longer on the board.");
      const notes = str(t.notes).trim(), due = str(t.due);
      return textData([str(t.title), notes, due && `Due ${due}`].filter(Boolean).join("\n\n"), str(t.title));
    }
    case "event": {
      // The day it was found on, as Schedule lists it: a repeating event is sent as it is that day. Who is on it and its call stay.
      const day = str(h.params?.day);
      const e = list((await ask(id, { from: day, to: day, limit: 100 }) as { events?: unknown } | null)?.events).find((x) => x.id === ref);
      if (!e) return no("That event is no longer in your calendar.");
      if (e.private === true || e.busy === true || e.redacted === true) return no("That event is private, so it stays in your calendar.");
      const title = str(e.title) || h.title;
      return textData([title, eventWhen(str(e.start), str(e.end)), str(e.notes).trim()].filter(Boolean).join("\n\n"), title);
    }
    default: return no("That cannot be sent to another app.");
  }
}
