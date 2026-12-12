// Living seams (labs, core setting `labs.seams`; CONTRACT § 5 "Seam crossings"): tell the shell when text, a link or a
// picture taken from another pane lands in a chat's message box (pasted or dropped), by kind only, never the words or the
// file. Nothing outside the message box is reported (Bot Studio, settings, search fields), and a file the box refuses is
// not a crossing. The shell records it as a seam only when another Mini pane copied it or dragged it; a paste from another
// program is not one.
import { mini, type SeamUi } from "@mini/sdk";
import { parseSeamPlace, parseSeamQuote, SEAM_QUOTE, SEAM_TAKE_MAX, SEAM_UNDO, SEAM_UPDATE, type SeamPlace } from "@mini/types/seam";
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

// ---------------------------------------------------------------- where in the Agent it came from
//
// Living seams, a copy or drag out of a chat leads back to the message (round seventy). People ask the Agent and then move
// its answer into a document. The ledger's "Go to where it came from" only focused the Agent's pane, so a passage pasted from
// a long chat could not be found again. Now a copy or drag of text in a message on screen (a selection, or the message's own
// Copy in its menu) names the chat and the message by their ids, which the Agent already has (`mini.seam.place`). The SDK
// reads it at each copy and drag start, and a Lasso quote or send carries the place of the selection it was made from.
// Ids only reach the shell, never the words. The shell hands the place back to this pane alone, on the person's press there;
// `seamItemOf` and `showSeamItem` (ui/chatPlace.ts) open that chat and bring the message into view. Only the view moves.

/** A message row in the chat thread (Chat.tsx); the Panel and the other pages have none. */
export const SEAM_ITEM_ROW = ".ag-thread > [data-item]";
/** The menu of one message (MessageMenu.tsx), which names the message it belongs to. */
export const SEAM_ITEM_MENU = "[data-seam-item]";

const elementOf = (n: Node | null | undefined): Element | null => (!n ? null : n.nodeType === 1 ? (n as Element) : n.parentElement);

/** The message an element sits in or whose menu it is in, or null. Nothing in the message box counts. */
function itemAt(el: Element | null): string | null {
  if (!el || el.closest(CHAT_BOX)) return null;
  const menu = el.closest(SEAM_ITEM_MENU)?.getAttribute("data-seam-item");
  if (menu) return menu;
  return el.closest(SEAM_ITEM_ROW)?.getAttribute("data-item") || null;
}

/**
 * Where a copy or drag in `doc` comes from: the chat on screen (`convId`) and the message it is in, as the view params that
 * open it again (`{ conversationId, seamItem, seam: true }`), or null. Looked for in the focused message menu (its Copy), then
 * where the selection starts, then an open message menu (a press that left the focus on the page), then the focused element.
 * Only a message of that chat counts (`items`, its ids); a selection in the message box, the Panel or any other page names
 * none.
 */
export function chatSeamPlace(doc: Document, convId: string | null | undefined, items: readonly string[]): SeamPlace | null {
  if (!convId) return null;
  const active = doc.activeElement;
  const sel = doc.getSelection?.();
  const selected = sel && !sel.isCollapsed && sel.rangeCount > 0 ? elementOf(sel.getRangeAt(0).startContainer) : null;
  const menus = doc.querySelectorAll(SEAM_ITEM_MENU);
  const openMenu = menus.length === 1 ? menus[0] ?? null : null;
  const inMenu = active?.closest(SEAM_ITEM_MENU) ? active : null;
  const item = itemAt(inMenu) ?? (selected ? itemAt(selected) : itemAt(openMenu) ?? itemAt(active));
  if (!item || !items.includes(item)) return null;
  return parseSeamPlace({ conversationId: convId, seamItem: item, seam: true });
}

/** What `placeChatSeams` reads of the controller. */
export interface SeamPlaceController { state: { conv?: { id: string; items: readonly { id: string }[] } } }

/** Say where a copy or drag from a chat comes from (`mini.seam.place`). Returns a function that stops it. */
export function placeChatSeams(c: SeamPlaceController, seam: Partial<SeamUi> | undefined = (mini as { seam?: SeamUi }).seam, doc: Document = document): () => void {
  return seam?.place?.(() => {
    const conv = c.state.conv;
    return conv ? chatSeamPlace(doc, conv.id, conv.items.map((i) => i.id)) : null;
  }) ?? (() => {});
}
