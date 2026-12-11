// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when text, a link or a
// picture taken from another pane lands in a chat's message box (pasted or dropped), by kind only, never the words or the
// file. Nothing outside the message box is reported (Bot Studio, settings, search fields), and a file the box refuses is
// not a crossing. The shell records it as a seam only when another Mini pane copied it or dragged it; a paste from another
// program is not one.
import { mini, type SeamUi } from "@mini/sdk";
import { parseSeamQuote, SEAM_QUOTE, SEAM_TAKE_MAX, SEAM_UNDO, SEAM_UPDATE } from "@mini/types/seam";
import { boxRefusal, createBoxLandings, landedEdit, quoteDraft } from "./core/seam-box";
import { imageFiles } from "./ui/images";

/** The message box: every composer (the chat's, the panel's, the hero one) marks itself as this region. */
export const CHAT_BOX = '[data-mini-region="composer"]';

/** Whether a paste or drop at `e` is one the Agent leaves out: outside a message box, or files of which it takes none. */
export function outsideChat(e: Event): boolean {
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function" || !target.closest(CHAT_BOX)) return true;
  if (e.type !== "drop") return false;
  const dt = (e as DragEvent).dataTransfer;
  const hasFiles = !!dt && (Array.from(dt.types ?? []).includes("Files") || (dt.files?.length ?? 0) > 0);
  return hasFiles && imageFiles(dt).length === 0;
}

/** The watch's `landing` option, for Undo in the seam's ledger: asked at each paste or drop it reports, before the box takes it. */
export type BoxLandingOpt = (e: Event) => (() => string | null | undefined) | null | undefined;

export function watchSeams(seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam, landing?: BoxLandingOpt): () => void {
  return seam?.watch?.(undefined, landing ? { skip: outsideChat, landing } : { skip: outsideChat }) ?? (() => {});
}

// ---------------------------------------------------------------- the message box takes back out, swaps and quotes
//
// With Living seams on, what lands in a chat's message box from the pane beside it gets a landing token (ids only), so the
// seam's ledger offers Undo, and Take the change when it came from a living source. The shell's Lasso card also offers
// "Quote into Agent" beside text selected in that pane. Each runs only on the person's press there, and only ever changes
// the unsent draft in the message box of the chat on screen: nothing is sent, nothing runs. The words stay here.

/** What `answerSeams` needs of the controller. */
export interface SeamBoxController {
  state: { conv?: { id: string } };
  seamQuoteIn(text: string): void;
  seamSwapInBox(piece: string, put: string, tidy?: boolean): Promise<{ ok: boolean; reason?: string }>;
  noteHandedIn?(text: string): void;
}

/** What `answerSeams` needs of the SDK. */
export interface SeamBoxMini {
  handle(name: string, fn: (input: unknown) => unknown): () => void;
}

/**
 * Answer the shell's `seam.quote`, `seam.undo` and `seam.update` for the message box, and give the `landing` option for the
 * watch. Returns the option and a function that stops the answers.
 */
export function answerSeams(m: SeamBoxMini, c: SeamBoxController, landings = createBoxLandings()): { landing: BoxLandingOpt; stop: () => void } {
  const onScreen = () => c.state.conv?.id ?? null;
  const landing: BoxLandingOpt = (e) => {
    const box = e.target instanceof HTMLTextAreaElement && !outsideChat(e) ? e.target : null;
    if (!box || box.readOnly || box.disabled) return null;
    const before = box.value, convId = onScreen();
    return () => {
      if (!box.isConnected || onScreen() !== convId) return null;
      const edit = landedEdit(before, box.value);
      return edit ? landings.add({ convId, ...edit, tidy: false }) : null;
    };
  };
  const offQuote = m.handle(SEAM_QUOTE, (input: unknown) => {
    const q = parseSeamQuote(input);
    if (!q) return { ok: false, reason: "The Agent could not read that quote." };
    const block = quoteDraft(q);
    const convId = onScreen();
    c.seamQuoteIn(block);
    return { ok: true, landing: landings.add({ convId, inserted: block, replaced: "", tidy: true }) };
  });
  const offUndo = m.handle(SEAM_UNDO, async (input: unknown) => {
    const token = (input as { landing?: unknown } | null | undefined)?.landing;
    const l = landings.get(token);
    if (!l || typeof token !== "string") return { ok: false, reason: "The Agent no longer knows where that went." };
    const no = boxRefusal(l, onScreen());
    if (no) return { ok: false, reason: no };
    const r = await c.seamSwapInBox(l.inserted, l.replaced, l.tidy);
    if (r.ok) landings.drop(token);
    return r;
  });
  const offUpdate = m.handle(SEAM_UPDATE, async (input: unknown) => {
    const { landing: token, text } = (input ?? {}) as { landing?: unknown; text?: unknown };
    const l = landings.get(token);
    if (!l || typeof token !== "string") return { ok: false, reason: "The Agent no longer knows where that went." };
    if (typeof text !== "string" || !text.trim() || text.length > SEAM_TAKE_MAX) return { ok: false, reason: "The Agent could not take that change." };
    const no = boxRefusal(l, onScreen());
    if (no) return { ok: false, reason: no };
    const r = await c.seamSwapInBox(l.inserted, text);
    if (r.ok) {
      // Stain (labs): words that came in from another pane are not the person's own.
      c.noteHandedIn?.(text);
      l.inserted = text;
    }
    return r;
  });
  return { landing, stop: () => { offQuote(); offUndo(); offUpdate(); } };
}
