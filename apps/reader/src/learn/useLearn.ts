// Learn a PDF's words (Labs: `labsLearnWords`): the deck of the PDF that is open. Which cards are its words' is kept on this
// device, one key for a workspace and PDF. Flashcards is asked how they stand once when the PDF opens and each time the person
// comes back to the Reader, never on a timer, and only about a deck made or taken from here. Words are sent only by `learn`, on a
// press. The rules are in steps.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { reducedMotion } from "@mini/kit";
import type { Term } from "../labs/terms";
import { read, useActionsHere } from "../neighbours/client";
import { onTop } from "../stored";
import type { Step } from "./known";
import {
  ACTIONS, FLASHCARDS_APP, LIMITS, WANTED, allKnown, cardOf, cardWords, deckName, isOurs, learnKey, learnable, match, movedOn, plain, readAdded, readDeck, readDecks, readLink, sameLink, STEP_WORDS, wordCount, writeLink,
  type Deck, type DeckCard, type Link,
} from "./steps";

/** Coming back is heard more than once; a press in a pane beside another app is a smaller coming back than being shown again. */
const SHOWN_MS = 1000, PRESSED_MS = 10_000;
/** Decks of the PDF's own name that are looked into before giving up on a name. */
const NAMES_MAX = 6;
/** What Flashcards takes for a deck's id, so not for a name. */
const LIKE_ID = /^d_[a-z0-9]{8,}$/;

const NO_ANSWER = "Flashcards did not answer. Nothing was added. Try again.";
const GONE = "The deck for this PDF is no longer in Flashcards.";
const NONE: ReadonlyMap<string, Step> = new Map();
const workspaceNow = (): string => { try { return mini.context?.workspace || ""; } catch { return ""; } };
const same = (a: string, b: string): boolean => plain(a).toLowerCase() === plain(b).toLowerCase();

/** A deck with its cards; "gone" when Flashcards is there and says it is not; null when it did not say. */
async function look(id: string): Promise<Deck | "gone" | null> {
  const deck = readDeck(await read(ACTIONS.deck, { deck: id }));
  if (deck?.id === id) return deck;
  // A refusal does not say why in a way that can be trusted, so the list of decks decides.
  const decks = readDecks(await read(ACTIONS.decks, {}));
  return decks && !decks.some((d) => d.id === id) ? "gone" : null;
}

/** Why Flashcards took nothing, for the person. */
function refusal(e: unknown): string {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (code === "forbidden" || code === "denied_by_rule" || code === "request_denied" || code === "capability_not_granted" || code === "capability_not_declared") return "Reader was not allowed to add words to Flashcards. Nothing was added.";
  if (code === "timeout" || code === "request_expired") return "Flashcards has not answered yet. You can try again: a word it has already is not added twice.";
  const said = plain(message).slice(0, 200);
  return /\s/.test(said) ? `Flashcards did not add the words. ${said}` : "Flashcards did not add the words. Try again.";
}

type Told = { deck: Deck; cards: ReadonlyMap<string, DeckCard> } | "gone" | null;
/** Where something is said: on this term's card, or "" for the list. */
interface Note { at: string; text: string; bad?: true }

export interface Learn {
  /** Flashcards is here, with all that is needed. */
  here: boolean;
  /** This PDF has a place in the workspace, so what is learned of it can be kept. */
  keeps: boolean;
  steps: ReadonlyMap<string, Step>;
  rub: ReadonlyMap<string, Step>;
  rubbed(term: string): void;
  /** The deck, as last heard of; null with none, or with one that is gone. */
  deck: { id: string; name: string; ready: number; where?: string } | null;
  gone: boolean;
  /** The words the last deck had, for making it again. */
  had: readonly string[];
  /** Terms that could be sent. */
  left: readonly Term[];
  busy: { at: string; waiting: boolean } | null;
  note: Note | null;
  /** "Learning, back on Friday"; "" for a term with no card. */
  words(term: string): string;
  /** Sends the terms' cards. True once they are in the deck. */
  learn(terms: readonly Term[], at?: string): Promise<boolean>;
  open(): void;
}

export interface LearnDeps { path: string; title: string; terms: readonly Term[]; tell(text: string): void; say(text: string): void; problem(text: string): void }

export function useLearn(deps: LearnDeps): Learn {
  const { path, terms } = deps;
  const [, setPlace] = useState("");
  const workspace = workspaceNow(), key = path && workspace ? learnKey(workspace, path) : null;
  const actions = useActionsHere(true, WANTED), here = WANTED.every((id) => actions.has(id));
  const [held, setHeld] = useState<{ key: string; link: Link | null } | null>(null);
  const [heard, setHeard] = useState<{ key: string; told: Told }>({ key: "", told: null });
  const [rub, setRub] = useState<ReadonlyMap<string, Step>>(NONE);
  const [busy, setBusy] = useState<Learn["busy"]>(null);
  const [note, setNote] = useState<Note | null>(null);
  const loaded = held !== null && held.key === key, link = loaded ? held.link : null, told = heard.key === key ? heard.told : null;
  const now = useRef({ deps, key, workspace, link, told });
  now.current = { deps, key, workspace, link, told };
  const alive = useRef(true), sending = useRef(false);
  /** The newest question about the deck. An answer to an older one may not know the words added since. */
  const asks = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // ---- coming back -----------------------------------------------------------------------------------------------------
  const [back, setBack] = useState(0);
  const looked = useRef(Date.now());
  useEffect(() => {
    const again = (after: number) => { if (Date.now() - looked.current < after) return; looked.current = Date.now(); setBack((n) => n + 1); };
    const pressed = () => again(PRESSED_MS);
    const offs = [mini.on("visibility", (visible) => { if (visible) again(SHOWN_MS); }), mini.on("context", () => setPlace(workspaceNow()))];
    // Flashcards open beside the Reader hides nothing: the person comes back by pressing here.
    window.addEventListener("focus", pressed);
    return () => { for (const off of offs) off(); window.removeEventListener("focus", pressed); };
  }, []);

  // ---- kept on this device ---------------------------------------------------------------------------------------------
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  /** Written on top of what is stored now, one write after another, so another Reader pane's words are kept. */
  const change = useCallback((to: string, ws: string, fn: (stored: Link | null) => Link): Promise<void> => {
    const run = writes.current.then(() => onTop(mini.kv, to, ws, (raw) => { const stored = readLink(raw), next = fn(stored); return stored && sameLink(stored, next) ? undefined : writeLink(next); }));
    writes.current = run.catch(() => {});
    return run;
  }, []);
  useEffect(() => {
    setRub(NONE); setNote(null);
    if (!key) return;
    let on = true;
    void mini.kv.get(key, workspace).then((raw) => { if (on) setHeld({ key, link: readLink(raw) }); })
      .catch(() => { if (on) now.current.deps.problem("Couldn’t read which of this PDF’s words you are learning. Try opening it again."); });
    return () => { on = false; };
  }, [key, workspace]);

  // ---- how the cards stand now -----------------------------------------------------------------------------------------
  /** Lays the deck beside the terms, keeps the steps it shows, and rubs the lines of the words that moved on. */
  const settle = useCallback((at: string, ws: string, from: Link | null, deck: Deck) => {
    const n = now.current;
    if (!alive.current || n.key !== at) return;
    const laid = match(from, n.deps.terms, deck), { link: next, say } = allKnown(laid.link);
    setHeard({ key: at, told: { deck, cards: laid.cards } });
    setHeld({ key: at, link: next });
    const moved = reducedMotion() ? NONE : movedOn(from, next);
    if (moved.size) setRub((was) => new Map([...moved, ...was]));
    if (say) n.deps.tell(next.cards.size === 1 ? "You know the word you chose from this PDF." : `You know all ${next.cards.size} words you chose from this PDF.`);
    if (!from || !sameLink(from, next)) void change(at, ws, (stored) => (stored && stored.deck !== next.deck ? stored : next)).catch(() => {});
  }, [change]);
  const deckId = link?.deck;
  useEffect(() => {
    if (!key || !here || !deckId || sending.current) return;
    let on = true;
    const ask = ++asks.current;
    looked.current = Date.now();
    void look(deckId).then((found) => {
      const n = now.current;
      if (!on || ask !== asks.current || n.key !== key || n.link?.deck !== deckId) return;
      if (found === "gone") setHeard({ key, told: "gone" }); else if (found) settle(key, workspace, n.link, found);
    });
    return () => { on = false; };
  }, [key, here, deckId, back, terms]);

  // ---- on the person's press -------------------------------------------------------------------------------------------
  const learn = useCallback(async (picked: readonly Term[], where = ""): Promise<boolean> => {
    const { key: at, workspace: ws, link: linked, told: before, deps: d } = now.current;
    if (!at || sending.current || !picked.length) return false;
    const still = () => alive.current && now.current.key === at && workspaceNow() === ws;
    const stop = (text: string) => { if (still()) { setNote({ at: where, text, bad: true }); d.say(text); } return false; };
    sending.current = true;
    asks.current++;
    setBusy({ at: where, waiting: false });
    setNote(null);
    try {
      let deck: Deck | null = null, name = "";
      if (linked && before !== "gone") {
        const found = await look(linked.deck);
        if (!still()) return false;
        if (found === "gone") { setHeard({ key: at, told: "gone" }); return stop(`${GONE} Nothing was added.`); }
        if (!found) return stop(NO_ANSWER);
        // Shared since it was last looked at: the person is told who gets the words before any go.
        if (found.where && found.where !== before?.deck.where) { settle(at, ws, linked, found); return stop(`“${found.name}” is shared with ${found.where}. Everyone there gets the words you add. Press again to add them.`); }
        deck = found;
      } else {
        const decks = readDecks(await read(ACTIONS.decks, {}));
        if (!decks) return stop(NO_ANSWER);
        for (let n = 1; n <= NAMES_MAX && !deck && !name; n++) {
          const wanted = deckName(d.title, n), there = decks.filter((x) => same(x.name, wanted));
          if (!there.length) { if (!LIKE_ID.test(wanted)) name = wanted; continue; }
          // This PDF's own deck from before (the PDF was renamed, or this is another device) is gone on with. A deck that is
          // someone's own, or shared, is left alone.
          const one = there.length === 1 && !there[0]?.where ? await look(there[0]?.id ?? "") : null;
          if (one && one !== "gone" && isOurs(one, d.terms)) deck = one;
        }
        if (!deck && !name) return stop(`You have several decks called “${deckName(d.title)}”. Rename one in Flashcards, then try again.`);
      }
      const from = deck ? match(deck.id === linked?.deck ? linked : null, d.terms, deck) : null;
      const send = picked.filter((t) => !from?.cards.has(t.key)).slice(0, LIMITS.cards), cards = send.flatMap((t) => cardOf(t) ?? []);
      if (!still()) return false;
      let into: { id: string; name: string } | null = deck;
      if (cards.length) {
        try { into = readAdded(await mini.call<unknown>(ACTIONS.add, { deck: deck ? deck.id : name, cards }, { onPending: () => { if (alive.current) setBusy({ at: where, waiting: true }); } })); }
        catch (e) { return stop(refusal(e)); }
      }
      if (!into) return stop("Flashcards answered something Reader could not read. Look there before you try again.");
      const next: Link = {
        deck: into.id, name: into.name,
        cards: new Map([...(from?.link.cards ?? []), ...send.map((t) => [t.key, { front: cardOf(t)?.front ?? plain(t.term), step: 0 as const }] as const)]),
      };
      // Kept where it belongs, whatever is in front by now.
      let kept = true;
      try { await change(at, ws, () => next); } catch { kept = false; }
      if (!still()) return true;
      setHeld({ key: at, link: next });
      setHeard({ key: at, told: null });
      const one = send.length === 1 ? `“${plain(send[0]?.term)}” is` : `${wordCount(send.length)} are`;
      const text = !send.length ? `${picked.length === 1 ? "It was" : "These words were"} in “${into.name}” already.` : `${one} in “${into.name}” now.${kept ? "" : " Reader could not keep a note of it here, so the page may not show it next time."}`;
      setNote({ at: where, text });
      d.say(text);
      const after = await look(into.id);
      if (after && after !== "gone") settle(at, ws, next, after);
      return true;
    } finally {
      sending.current = false;
      if (alive.current) setBusy(null);
    }
  }, [change, settle]);

  const open = useCallback(() => {
    const { told: t, link: l, deps: d } = now.current, id = t && t !== "gone" ? t.deck.id : l?.deck;
    if (!id) return;
    const review = !!t && t !== "gone" && t.deck.ready > 0;
    try { mini.ui.openView({ app: FLASHCARDS_APP, view: "main", slot: "pane", params: { ...(review ? { review: true } : {}), deck: id } } as Parameters<typeof mini.ui.openView>[0]); }
    catch { d.problem("Flashcards could not be opened."); }
  }, []);
  const rubbed = useCallback((term: string) => setRub((was) => { if (!was.has(term)) return was; const next = new Map(was); next.delete(term); return next; }), []);

  const gone = told === "gone", cards = told && told !== "gone" ? told.cards : null;
  // What the lines showed last stands until Flashcards says otherwise, so a page opens as it was left.
  const steps = useMemo<ReadonlyMap<string, Step>>(() => (gone || !link ? NONE : new Map([...link.cards].map(([t, c]) => [t, c.step]))), [gone, link]);
  const left = useMemo(() => learnable(terms).filter((t) => !steps.has(t.key)), [terms, steps]);
  const deck = useMemo(() => (told && told !== "gone" ? told.deck : link && !gone ? { id: link.deck, name: link.name, ready: 0 } : null), [told, link, gone]);
  const words = useCallback((term: string) => { const c = cards?.get(term), step = steps.get(term); return c ? cardWords(c, Date.now()) : step === undefined ? "" : step === 0 ? "New in Flashcards" : STEP_WORDS[step]; }, [cards, steps]);
  return {
    here: here && (loaded || key === null), keeps: key !== null, steps, rub, rubbed, gone, left, busy, note, learn, open, deck, words,
    had: gone && link ? [...link.cards.keys()] : [],
  };
}
