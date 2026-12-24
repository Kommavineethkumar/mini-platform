// Living seams, quote the selection (round thirty-seven; docs/design/mini-vision/shell.html#living-seams, the hub's "Quote
// the selection": "quoted with its source"). The seam already saw a paste, a drop, a send and what the Agent moved, but a
// quote of what the person is reading, carried with where it came from, was the one crossing of the hub's demo left. With
// the lab on, the Lasso card beside a text selection lists "Quote into Notes on the right" for each pane across a seam from
// the selection's pane (the divider beside it, or the dock's top edge) whose app takes a quote.
//
// Nothing moves without the person's press of that row. Then, and only then, the shell sends that one pane the command
// `seam.quote { text, title?, url?, from? }` (`@mini/types/seam`, `parseSeamQuote`: the address loses its query and
// fragment, the title is one plain line). The app puts it where the person is writing, as a quote with its source line,
// and answers with a landing token, so the crossing is recorded on the seam as kind "quote" and the ledger's Undo takes it
// back out. The words, title and address pass through the shell for that press only: the log keeps kinds and the token.
// Nothing is sent to any other pane, nothing leaves the device, and nothing runs with the lab (`labs.seams`) off.
//
// Panes.tsx publishes what is on screen (`publishSeamLayout`): the columns as drawn, the dock and the panes above it. A
// layout with one pane at a time (narrow, phone) has no seams, so nothing is offered.
import { signal } from "@preact/signals";
import { parseSeamCite, parseSeamLanding, parseSeamPlace, parseSeamQuote, SEAM_CITE, SEAM_QUOTE, type SeamPlace } from "@mini/types/seam";
import { callFrame, frameById } from "../frame/bridge";
import type { FrameCommandReply } from "./bridgeMsg";
import { labSeams } from "./labs";
import { closeLasso, lassoRun, lassoSelection, type LassoRunState, type LassoSelection } from "./lasso";
import type { ShownPane } from "./seamDivider";
import { recordSeam } from "./seamsSession";
import { appById, toast } from "./store";

/**
 * The apps whose panes take a quote (`seam.quote`). Notes puts it in the note being written; the Agent puts it in the
 * message box of the chat on screen as an unsent draft (round thirty-nine), which the person reads and sends, or not; the
 * Canvas puts it on the person's own board open there as a sticky note with its source (round forty-one); the Editor writes
 * it into the file in front, after the caret's line, as a quoted paragraph in Markdown or comment lines in code (round
 * fifty-six), never saving it.
 */
export const QUOTE_TAKERS: readonly string[] = ["dev.mini.notes", "dev.mini.agent", "dev.mini.canvas", "dev.mini.editor"];
/** How long the receiving app has to answer. */
export const SEAM_QUOTE_TIMEOUT_MS = 5000;
/**
 * The apps whose panes name a quote's source when asked (`seam.cite`), which their selection reports cannot carry: the
 * Reader names the PDF and the page a selection starts on ("Deep-sea vents, p. 12", round seventy-two); Notes names the
 * note ("Ring buffers") and the Editor the file and line ("seams.ts, line 42", round seventy-four), so a quote out of them
 * no longer lands as only "From Notes" or "From Editor".
 */
export const CITE_GIVERS: readonly string[] = ["dev.mini.reader", "dev.mini.notes", "dev.mini.editor"];
/** How long the source pane has to name its source; past it the quote goes as it would have, without that line. */
export const SEAM_CITE_TIMEOUT_MS = 1500;

// ---------------------------------------------------------------- what is on screen

/** The panes on screen as the seams see them: the columns as drawn (null for an empty slot), the dock, and the panes above its top edge. */
export interface SeamLayout { slots: (ShownPane | null)[]; dock: ShownPane | null; above: (ShownPane | null)[] }

/** What Panes.tsx last drew, while the lab is on; null otherwise. */
export const seamLayout = signal<SeamLayout | null>(null);

const plain = (p: ShownPane | null | undefined): ShownPane | null => (p ? { id: p.id, appId: p.appId } : null);
const keyOf = (l: SeamLayout | null): string => JSON.stringify(l);

/** Panes.tsx: what is on screen now (null with the lab off or while a pane is being dragged). Only a real change is published. */
export function publishSeamLayout(l: SeamLayout | null): void {
  const next = l ? { slots: l.slots.map(plain), dock: plain(l.dock), above: l.above.map(plain) } : null;
  if (keyOf(next) !== keyOf(seamLayout.peek())) seamLayout.value = next;
}

labSeams.subscribe((on) => { if (!on) seamLayout.value = null; });

/** Where a pane across a seam sits from the selection's pane: beside it, in the dock under it, or above the dock it is in. */
export type QuoteSide = "left" | "right" | "dock" | "above";

/** A pane across a seam from the selection's: its layout item, its app, where it sits and, above the dock, its column. */
export interface QuoteTarget { item: string; app: string; side: QuoteSide; column?: number }

/**
 * The panes across a seam from pane `from`: the nearest column before and after it, passing an empty slot (round sixty-eight:
 * a crossing over an empty slot is drawn on the dividers beside it), the dock under it when its top edge borders `from`, or,
 * from the dock, every pane above that edge. Left to right; none when `from` is not on screen.
 */
export function seamNeighbours(from: string | null | undefined, l: SeamLayout | null): QuoteTarget[] {
  if (!from || !l) return [];
  const out: QuoteTarget[] = [];
  const col = l.slots.findIndex((p) => p?.id === from);
  if (col >= 0) {
    const before = l.slots.slice(0, col).reverse().find((p): p is ShownPane => !!p && p.id !== from);
    const after = l.slots.slice(col + 1).find((p): p is ShownPane => !!p && p.id !== from);
    if (before) out.push({ item: before.id, app: before.appId, side: "left" });
    if (after) out.push({ item: after.id, app: after.appId, side: "right" });
  }
  const dock = l.dock;
  if (dock) {
    const ups = l.above.map((p, column) => (p && p.id !== dock.id ? { p, column } : null)).filter((x): x is { p: ShownPane; column: number } => !!x);
    if (dock.id === from) for (const { p, column } of ups) out.push({ item: p.id, app: p.appId, side: "above", column });
    else if (ups.some(({ p }) => p.id === from)) out.push({ item: dock.id, app: dock.appId, side: "dock" });
  }
  return out;
}

/** The panes across a seam from `from` that take a quote (`QUOTE_TAKERS`). */
export function quoteTargets(from: string | null | undefined, l: SeamLayout | null, takers: readonly string[] = QUOTE_TAKERS): QuoteTarget[] {
  return seamNeighbours(from, l).filter((t) => takers.includes(t.app));
}

/** "Quote into Notes on the right": a row's label. Two panes above the dock that show the same app are told apart by column. */
export function quoteLabel(t: QuoteTarget, name: string, all: readonly QuoteTarget[] = [t]): string {
  if (t.side === "left") return `Quote into ${name} on the left`;
  if (t.side === "right") return `Quote into ${name} on the right`;
  if (t.side === "dock") return `Quote into ${name} in the dock`;
  const twin = all.some((o) => o !== t && o.side === "above" && o.app === t.app);
  return twin && t.column !== undefined ? `Quote into ${name} above, column ${t.column + 1}` : `Quote into ${name} above`;
}

// ---------------------------------------------------------------- where the selection was made (round sixty)
//
// The hub's quote is "quoted with its source", and the ledger's row for it had "Go to where it came from", but that press
// only focused the pane: the quote named no place, so a passage quoted out of a PDF, a note, a file or a tab could not be
// found again from the seam, though a copy of the same passage could (rounds fifteen, sixteen and fifty-two). Now the
// app's report of the selection carries its seam place (`mini.seam.place`, read by the SDK when the selection is reported,
// ids only), the Lasso keeps it with the selection while the lab is on, and the quote's crossing records it, so the press
// opens that place in the pane it came from: the PDF at that page and paragraph, the note, the file at that line, the tab.
// Nothing is handed to any pane without that press, and nothing but ids reaches the log.

/** A selection report's place as the Lasso keeps it: ids only (`parseSeamPlace`), and nothing with the lab off. */
export function selectionSeamPlace(raw: unknown): SeamPlace | undefined {
  if (!labSeams.peek()) return undefined;
  return parseSeamPlace(raw) ?? undefined;
}

// ---------------------------------------------------------------- the press

export interface SeamQuoteDeps {
  /** Send pane `item` a command, only while it still shows `app`; `{ error: { code: "gone" } }` otherwise. */
  call: (item: string, app: string, name: string, args: unknown, timeoutMs?: number) => Promise<FrameCommandReply>;
  toast: (text: string) => void;
}

export const seamQuoteDeps: SeamQuoteDeps = {
  call: (item, app, name, args, timeoutMs = SEAM_QUOTE_TIMEOUT_MS) => {
    const ctx = frameById(item);
    return ctx?.ready && ctx.appId === app
      ? callFrame(ctx, name, args, timeoutMs)
      : Promise.resolve({ error: { code: "gone", message: "That pane is not showing it now." } });
  },
  toast: (text) => { toast(text, { icon: "check" }); },
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const reasonOf = (o: unknown): string => (isRecord(o) && typeof o.reason === "string" ? o.reason.trim().slice(0, 140) : "");

// ---------------------------------------------------------------- the source in its app's words (round seventy-two)
//
// A quote out of a PDF landed as "From Reader": the Reader's selection is in its own page, so its report carries no title
// and no address, and the person had to find the paper and page again to cite it. On the press, and only then, the shell
// asks the pane the selection was made in, when its app names its sources (CITE_GIVERS) and the selection carries that
// app's own place, for one plain line naming it (`seam.cite { place }`). The line becomes the quote's title for that press
// only: it is never kept, never logged and never sent to any pane but the one the quote goes into. An app that does not
// answer in time, refuses or gives a line too long leaves the quote as it was.

/** The place to ask `sel`'s pane to name, or null when there is nothing to ask (another app, no place, the lab off). */
export function citePlace(sel: LassoSelection, givers: readonly string[] = CITE_GIVERS): SeamPlace | null {
  if (!labSeams.peek() || !sel.item || !givers.includes(sel.app)) return null;
  return selectionSeamPlace(sel.place) ?? null;
}

/**
 * The source of `sel` in its own app's words, asked of the pane it was selected in, or undefined when that app does not name
 * its sources, the selection carries no place, the lab is off or the pane does not answer. Call only from the quote's press.
 */
export async function citeOf(sel: LassoSelection, deps: Pick<SeamQuoteDeps, "call">, givers: readonly string[] = CITE_GIVERS): Promise<string | undefined> {
  const place = citePlace(sel, givers);
  if (!place || !sel.item) return undefined;
  let got: FrameCommandReply;
  try { got = await deps.call(sel.item, sel.app, SEAM_CITE, { place }, SEAM_CITE_TIMEOUT_MS); } catch { return undefined; }
  if (got.error || !labSeams.peek()) return undefined;
  return parseSeamCite(got.output) ?? undefined;
}

/** Quotes waiting for their pane's answer, by pane, so a second press does not send a second one. */
const pending = new Set<string>();

/**
 * The person pressed "Quote into ..." for `sel`: hand the selection, with its title, address and app name, to pane `t` alone.
 * Call only from that press. Resolves to `{ ok: true }` once the app took it (the crossing is then on the seam, with its
 * landing token when the app gave one), or `{ ok: false, note }` with words for the card.
 */
export async function quoteAcross(sel: LassoSelection, t: QuoteTarget, toName: string, deps: SeamQuoteDeps = seamQuoteDeps): Promise<{ ok: true } | { ok: false; note: string }> {
  if (!labSeams.peek()) return { ok: false, note: "“Remember what moved between panes” is off." };
  if (sel.kind !== "text" || !sel.item) return { ok: false, note: "Only selected text can be quoted." };
  if (sel.item === t.item) return { ok: false, note: "That is the pane it was selected in." };
  if (!parseSeamQuote({ text: sel.text, title: sel.title, url: sel.url, from: sel.appName })) return { ok: false, note: "That selection can't be quoted." };
  if (pending.has(t.item)) return { ok: false, note: `Still waiting for ${toName}.` };
  pending.add(t.item);
  try {
    // The source in its app's words, when it names one (a PDF and its page); the selection's own title otherwise.
    // Asked only when there is something to ask, so any other quote goes to its pane at once, as before.
    const cite = citePlace(sel) ? await citeOf(sel, deps) : undefined;
    const q = parseSeamQuote({ text: sel.text, title: cite ?? sel.title, url: sel.url, from: sel.appName });
    if (!q) return { ok: false, note: "That selection can't be quoted." };
    if (!labSeams.peek()) return { ok: false, note: "“Remember what moved between panes” is off." };
    const got = await deps.call(t.item, t.app, SEAM_QUOTE, q);
    if (got.error?.code === "gone") return { ok: false, note: `${toName} is no longer open in that pane.` };
    if (got.error?.code === "timeout") return { ok: false, note: `${toName} did not answer in time.` };
    if (got.error) return { ok: false, note: `${toName} in that pane can't take a quote.` };
    const o = got.output;
    if (!isRecord(o) || o.ok !== true) return { ok: false, note: reasonOf(o) || `${toName} could not take the quote.` };
    const landing = parseSeamLanding(o.landing);
    // Where the selection was made, when its app said (ids only): the row's "Go to where it came from" leads back there.
    const place = selectionSeamPlace(sel.place);
    recordSeam({ from: { app: sel.app, item: sel.item }, to: { app: t.app, item: t.item }, kind: "quote", content: "text", ...(place ? { place } : {}), ...(landing ? { landing } : {}) });
    return { ok: true };
  } finally {
    pending.delete(t.item);
  }
}

/** The name the person knows pane `t`'s app by. */
export const quoteTargetName = (t: QuoteTarget): string => appById.peek().get(t.app)?.manifest.name ?? "that pane";

/**
 * The Lasso card's row for `t` was pressed: quote the card's selection there. The card shows "Quoting into Notes" while it
 * waits, closes with a short toast once it landed, or shows why not with Back. A card closed meanwhile is left closed.
 */
export async function runQuote(t: QuoteTarget, deps: SeamQuoteDeps = seamQuoteDeps): Promise<void> {
  const sel = lassoSelection.peek();
  if (!sel || lassoRun.peek().status === "running") return;
  const toName = quoteTargetName(t);
  const label = `Quoting into ${toName}`;
  const mine: LassoRunState = { status: "running", label };
  lassoRun.value = mine;
  const out = await quoteAcross(sel, t, toName, deps);
  if (lassoRun.peek() !== mine) return;
  if (out.ok) { closeLasso(); deps.toast(`Quoted into ${toName}`); }
  else lassoRun.value = { status: "error", label, error: out.note };
}
