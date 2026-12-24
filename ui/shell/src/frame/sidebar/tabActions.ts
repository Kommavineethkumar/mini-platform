// What a Browser tab, an Agent chat and a Terminal session can all do from their sidebar row, in the same words (D102):
//
// - "Open beside": the row in a pane of its own, beside what is in front, with Undo. A page moves there with its state (the
//   Browser's own move, state/tabDrop.ts); a chat or a session is shown there and stays open wherever else it is.
// - "Ask the Agent beside it": the Agent beside the row, with what the row holds attached as context: the page's address, the
//   session's latest output, or the other chat's text. It is a chip in the composer. Nothing is sent until the person asks.
//
// Only the person's press reads anything, only the row they pressed is read, and a private or hidden row offers neither to the
// Agent. A row that closed, moved or went somewhere else while its menu was open is refused rather than guessed at.
import { api } from "../../api/client";
import { announce } from "../../state/announce";
import { AGENT_APP, BROWSER_APP, TERMINAL_APP } from "../../state/labs";
import { columnSlots, dockOf, type ViewItem } from "../../state/layout";
import { canPair } from "../../state/pair";
import { entries, isSynthetic } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { appById, focused, layout, maxPanes, openView, openViewUndoable, toast } from "../../state/store";
import { tabAdoptParams } from "../../state/tabDrop";
import { callFrame, frameById } from "../bridge";
import { sidebarCommand } from "./commands";
import { pairTabWithAgent, tabOf } from "./dnd";

export type SharedKind = "page" | "chat" | "session";

/** Lines of a session, and characters of either, that go along: the newest part, the size the Agent keeps of one attachment. */
export const OUTPUT_LINES = 200;
export const MAX_CONTEXT = 39_000;

/** Which of the three a row is, or null for any other row. */
export function sharedKind(e: SbEntry): SharedKind | null {
  if (e.redacted || isSynthetic(e)) return null;
  if (e.appId === BROWSER_APP && e.kind === "tab") return "page";
  if (e.appId === AGENT_APP && e.kind === "chat") return "chat";
  if (e.appId === TERMINAL_APP && e.kind === "session") return "session";
  return null;
}

/** The row as its app publishes it now, or null when it is no longer the thing the person saw. */
function liveRow(e: SbEntry): SbEntry | null {
  const now = entries.value.find((x) => keyOf(x) === keyOf(e) && x.ownerInstance === e.ownerInstance);
  return now && now.kind === e.kind && !now.redacted && !now.private === !e.private && now.url === e.url ? now : null;
}

const onScreen = (): ViewItem[] => {
  const l = layout.value;
  return [...columnSlots(l, Math.min(l.mode, maxPanes.value) as typeof l.mode), dockOf(l)].filter((i): i is ViewItem => !!i);
};

// ---------------------------------------------------------------- open beside

/** What each kind of row asks its app's main view to show when it opens in a pane of its own. */
export function besideParams(kind: SharedKind, e: SbEntry): Record<string, unknown> {
  return kind === "page" ? tabAdoptParams(tabOf(e)) : kind === "chat" ? { conversationId: e.id } : { sessionId: e.id };
}

/** Offered when something else is in front: not for the row the person is looking at, nor with an empty screen. */
export function canOpenBeside(e: SbEntry): boolean {
  if (!sharedKind(e) || !canPair(e.appId) || maxPanes.value < 2 || !onScreen().length) return false;
  return !(e.state?.active && focused.value?.appId === e.appId && (!e.ownerInstance || e.ownerInstance === focused.value.id));
}

export function openRowBeside(e: SbEntry): boolean {
  const row = liveRow(e);
  const kind = row && sharedKind(row);
  if (!row || !kind || !canOpenBeside(row)) return false;
  const front = focused.peek()?.id;
  // Its app has a pane of its own on screen already: show it there, rather than a third pane of the same app.
  const there = onScreen().find((i) => i.id !== front && i.appId === row.appId && (kind !== "page" || i.id === row.ownerInstance));
  if (there) { void sidebarCommand(row, "activate", {}, there.id); return true; }
  const view = appById.peek().get(row.appId)?.manifest.views[0]?.id;
  return !!openViewUndoable({ appId: row.appId, viewId: view, slot: "pane", params: besideParams(kind, row), placement: "beside", newInstance: true }, row.title);
}

// ---------------------------------------------------------------- ask the Agent

/** The menu's words: a chat is asked about in another chat. */
export const askWords = (e: SbEntry): string => (sharedKind(e) === "chat" ? "Ask about it in a new chat" : "Ask the Agent beside it");

/** The row to ask about, as it is now, or null when it may not be handed to the Agent. */
export function askSource(e: SbEntry): SbEntry | null {
  if (!sharedKind(e) || e.private || !canPair(AGENT_APP)) return null;
  const row = liveRow(e);
  return row && !row.private ? row : null;
}

/** The newest part of a long text, from the start of a line, saying that the start was left out. */
export function newest(text: string, max = MAX_CONTEXT): string {
  const t = text.trimEnd();
  if (t.length <= max) return t;
  const cut = t.slice(t.length - max);
  const nl = cut.indexOf("\n");
  return `(The start is left out.)\n${nl >= 0 && nl < cut.length - 1 ? cut.slice(nl + 1) : cut}`;
}

/** Hand the Agent one attachment, in the Agent pane on screen or a new one beside what is open. Never sent. */
export function handToAgent(attachment: { kind: "terminal" | "text"; title: string; text: string } | { kind: "terminal" | "text"; title: string; text: string }[], prefill?: string, source = "pair"): boolean {
  const params = { attachments: Array.isArray(attachment) ? attachment : [attachment], source, ...(prefill ? { prefill } : {}) };
  const shown = onScreen().find((i) => i.appId === AGENT_APP);
  const views = appById.peek().get(AGENT_APP)?.manifest.views ?? [];
  const view = shown?.viewId ?? (views.find((v) => v.id === "panel") ?? views[0])?.id;
  return !!openView({ appId: AGENT_APP, viewId: view, params, ...(shown ? { instance: shown.id } : { slot: "pane" as const, placement: "beside" as const }) });
}

async function askAboutSession(row: SbEntry): Promise<boolean> {
  // The Terminal reads only a session one of its panes has open, so it is shown first: it is what the Agent will be beside.
  await sidebarCommand(row, "activate");
  const f = focused.peek();
  const pane = f?.appId === TERMINAL_APP ? f : onScreen().find((i) => i.appId === TERMINAL_APP);
  const frame = pane && frameById(pane.id);
  const res = frame ? await callFrame(frame, "terminal.output.v1", { sessionId: row.id, lines: OUTPUT_LINES }, 5_000) : null;
  const text = (res?.output as { text?: unknown } | undefined)?.text;
  if (typeof text !== "string") { toast("The Terminal could not read that session, so nothing was handed to the Agent.", { icon: "warn" }); return false; }
  if (!text.trim()) { toast("That session has no output yet, so there is nothing to ask about.", { icon: "info" }); return false; }
  if (!askSource(row)) return false;
  return handToAgent({ kind: "terminal", title: row.title, text: newest(text) });
}

async function askAboutChat(row: SbEntry): Promise<boolean> {
  const res = await api.invoke({ action: "agent.chat.export.v1", input: { conversationId: row.id, steps: false } }).catch(() => null);
  const text = res?.status === "ok" ? (res.output as { markdown?: unknown } | null)?.markdown : undefined;
  if (typeof text !== "string" || !text.trim()) { toast("The Agent could not read that chat, so nothing was attached.", { icon: "warn" }); return false; }
  if (!askSource(row)) return false;
  return handToAgent({ kind: "text", title: row.title, text: newest(text) });
}

/** The person asked for the Agent beside this row. Resolves true when it is there with the row attached. */
export async function askAgentAbout(e: SbEntry): Promise<boolean> {
  const row = askSource(e);
  if (!row) return false;
  const kind = sharedKind(row);
  if (kind === "page") return pairTabWithAgent(tabOf(row), row);
  const done = kind === "session" ? await askAboutSession(row) : await askAboutChat(row);
  if (done) announce(kind === "session" ? `The Agent is beside ${row.title}, with its latest output attached.` : `A new chat, with ${row.title} attached.`);
  return done;
}
