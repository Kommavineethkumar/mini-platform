// A live card made on the page itself (Labs, `labs.sitecards`; docs/design/live-cards.md, "Picked on the page"). The person takes parts
// of the page, by a right-click on one or from the card dialog, and clicks more. A bar above the page (ui/CardPartsBar.tsx) names
// them and has a box for what the card should show. Without words, the parts become the card as they are. With words, the agent
// chooses among the pieces of those parts, once, on that press. Either way the card opens filled in, and only Save keeps it.
//
// Loaded on first use (ui/Main.tsx), so none of this is in the first paint.
import { signal } from "@preact/signals";
import { askedCard, cardAsk, parsePieces, piecesScript, type AskedCard } from "./core/cardAsk";
import type { PickRefusal, PickedPart } from "./core/partsPicker";
import { MAX_PARTS, cardHost } from "./core/siteCards";
import { mini } from "./mini";
import { evalIn } from "./pages";
import { pickParts, type PartsPick } from "./partsPicker";
import { cardDraft, openPickedDraft } from "./siteCardEdit";
import { cardShown, mayHaveCard, siteCardsOn } from "./siteCards";
import { tabs } from "./state";

export const PARTS_TIP = "Click the parts you want on the card · click one again to let it go · ↑ wider · Enter when done";
/** How long the agent gets to choose. */
export const ASK_MS = 40_000;

export interface PartsPicking {
  tabId: string; url: string; host: string; parts: PickedPart[];
  /** What the person wants it to show, as typed so far. */
  want: string;
  /** The agent is choosing. */
  asking?: true;
  /** Why the last click took nothing. */
  refused?: { why: PickRefusal; n: number };
}
export const partsPicking = signal<PartsPicking | null>(null);
let pick: PartsPick | null = null;
/** Goes up when a pick starts or stops, so that an answer to an older one is dropped. */
let turn = 0;

const patch = (p: Partial<PartsPicking>): void => { const now = partsPicking.peek(); if (now) partsPicking.value = { ...now, ...p }; };
export const wantParts = (want: string): void => patch({ want });
export const dropPicked = (path: string): void => pick?.drop(path);
export const widenPicked = (): void => pick?.widen();
export function stopParts(): void { turn++; pick?.stop(); pick = null; partsPicking.value = null; }

/** Start picking on the tab's page, with the part at `at` when a right-click named one. False when this page can't have a card, or a pick is on. */
export async function startParts(tabId: string, o: { at?: { x: number; y: number }; want?: string } = {}): Promise<boolean> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId), host = tab && cardHost(tab.url);
  if (!tab || !host || !siteCardsOn.peek() || !mayHaveCard(tab)) return false;
  if (partsPicking.peek()) stopParts();
  const mine = ++turn;
  partsPicking.value = { tabId, url: tab.url, host, parts: [], want: o.want ?? "" };
  const got = await pickParts(tabId, {
    max: MAX_PARTS, tip: PARTS_TIP, ...(o.at ? { at: o.at } : {}),
    onChange: (s) => { if (turn === mine) patch({ parts: s.parts, refused: s.refused }); },
    onEnd: (how) => { if (turn !== mine) return; pick = null; if (how === "done") void makeCard(); else stopParts(); },
  });
  if (turn !== mine) { got?.stop(); return true; }
  if (!got) { stopParts(); return false; }
  pick = got;
  return true;
}

export type MadeOutcome = "shown" | "none" | "gone" | "busy";
async function askAgent(p: PartsPicking): Promise<AskedCard | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pieces = parsePieces(await evalIn<unknown>(p.tabId, piecesScript(p.parts.map((x) => x.path))));
    if (!pieces.length) return null;
    // Reading only, nothing written, one step: the way a suggested card asks it too (cardOffer.ts).
    const said = await Promise.race([
      mini.call<{ text?: unknown } | null>("agent.ask.v1", { prompt: cardAsk(p.host, p.want, pieces), mode: "read", dryRun: true, maxSteps: 1 }, { timeoutMs: ASK_MS }),
      new Promise<null>((done) => { timer = setTimeout(() => done(null), ASK_MS); }),
    ]);
    return askedCard(said?.text, pieces);
  } catch { return null; } finally { clearTimeout(timer); }
}

/** The parts are picked: open the card made of them, chosen by the agent when the person said what they want. */
export async function makeCard(): Promise<MadeOutcome> {
  const p = partsPicking.peek();
  if (!p || !p.parts.length) return "none";
  if (p.asking) return "busy";
  const mine = ++turn;
  pick?.stop(); pick = null;
  let said: AskedCard | null = null;
  if (p.want.trim()) {
    patch({ asking: true });
    said = await askAgent(p);
    // Closed, or started over, while it was choosing.
    if (turn !== mine) return "gone";
  }
  partsPicking.value = null;
  cardShown.value = true;
  const by = said ? "agent" as const : p.want.trim() ? "fallback" as const : "person" as const;
  const ok = await openPickedDraft(p.tabId, p.url, { parts: said?.parts ?? p.parts.map((x) => ({ path: x.path })), by, want: p.want, name: said?.name, look: said?.look });
  if (!ok) mini.ui.toastError(cardDraft.peek() ? "Finish the card that is open first." : "The page changed, so the card couldn't be made. Try again.");
  return ok ? "shown" : "gone";
}
