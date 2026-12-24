// The sheet behind "Add to collection…": what is being added (its picture, title and site), which collection, and an optional note.
// Focus opens on the collection field with the one used last chosen, so the usual add is the menu row and Enter.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Segmented } from "@mini/kit";
import { cardName, cardSite, cleanNote, NOTE_MAX, pageCardOf, priceWords, type Collection, type CollectionCard } from "../core/collections";
import { addCollecting, collecting, type Collecting } from "../collectCard";
import { collections, collectionsStatus, loadCollections, whyNot } from "../collections";
import type { SmallPicture } from "../smallPicture";
import { mini } from "../mini";
import { activeTab } from "../state";
import { useOcclusion } from "../tabActions";
import { SiteTile } from "./common";
import { CollectionPicker, useCollectionChoice } from "./CollectionPicker";
import "./Collections.css";

export function CollectDialog() {
  const what = collecting.value;
  return what ? <Sheet key={what.card.url + what.card.kind} what={what} /> : null;
}
const close = () => { collecting.value = null; };

const TITLES = { page: "Add this page to a collection", picture: "Add this picture to a collection", words: "Add these words to a collection" } as const;

function Sheet({ what }: { what: Collecting }) {
  useOcclusion(true, "collect");
  // Words selected on the page: the person says which of the two they meant.
  const [selected, setSelected] = useState(""), [part, setPart] = useState<"page" | "words">("page");
  const card = part === "words" ? { ...what.card, kind: "words" as const, words: selected } : what.card, all = collections.value, none = all.length === 0;
  const [picture, setPicture] = useState<SmallPicture | null | undefined>(undefined);
  const [price, setPrice] = useState<CollectionCard["price"]>(undefined);
  useEffect(() => {
    let here = true;
    void what.picture.then((p) => { if (here) setPicture(p); });
    void what.price.then((p) => { if (here) setPrice(p); });
    void what.selected?.then((w) => { if (here) setSelected(w); });
    return () => { here = false; };
  }, [what]);
  // What was looked at belongs to the workspace it was looked at in.
  useEffect(() => mini.on?.("context", close), []);
  const front = activeTab.value?.id === what.tabId;
  useEffect(() => { if (!front) close(); }, [front]);
  const blockedFor = (c: Collection) => (card.kind === "page" && pageCardOf(c, card.url) ? "Has this page" : "");
  const choice = useCollectionChoice(all, blockedFor);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  // The collection is the question, whatever stands above it: Enter adds, typing finds or names one.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const go = () => body.current?.querySelector("input")?.focus({ preventScroll: true });
    go();
    // The menu this came from is the shell's, and the page behind is a window of its own: either can take the keyboard back a moment later.
    const again = [80, 300].map((ms) => setTimeout(() => { if (!document.hasFocus()) go(); }, ms));
    return () => again.forEach(clearTimeout);
  }, []);
  const open = useRef(true);
  useEffect(() => () => { open.current = false; }, []);
  const add = async () => {
    const to = choice.target;
    if (busy || !to || choice.blocked) return;
    setBusy(true); setProblem("");
    try { await addCollecting(what, to, cleanNote(note), part === "words" ? selected : undefined); }
    catch (e) { if (open.current) setProblem(whyNot(e, "Couldn’t add that. Check your collections before trying again.")); }
    finally { if (open.current) setBusy(false); }
  };
  const site = cardSite(card), cost = part === "page" ? priceWords(price) : "";
  const ready = collectionsStatus.value === "ready";
  return (
    <Dialog title={TITLES[card.kind]} width={440} onClose={close} class="collect-dialog"
      footer={<><span class="collect-why" role="status">{choice.blocked && choice.at ? `This page is already in “${choice.at.name}”.` : ""}</span><Button onClick={close}>Cancel</Button>
        <Button kind="primary" onClick={() => void add()} disabled={busy || !ready || !choice.target || !!choice.blocked}>{busy ? "Adding…" : none ? "Create and add" : "Add"}</Button></>}>
      {selected && <Segmented kind="choice" label="What to add" value={part} onChange={setPart} items={[{ value: "page", label: "The page" }, { value: "words", label: "Selected words" }]} />}
      <div class={`collect-what ${card.kind}`}>
        {card.words
          ? <blockquote class="collect-words" dir="auto">{card.words}</blockquote>
          : <span class="collect-pic" data-waiting={picture === undefined ? "" : undefined}>{picture ? <img src={picture.data} alt={card.kind === "picture" ? "The picture you chose" : ""} draggable={false} /> : picture === null && <SiteTile url={card.url} title={card.title} size={22} />}</span>}
        <span class="collect-text">
          <strong dir="auto">{cardName(card)}</strong>
          <span class="muted">{[site, cost].filter(Boolean).join(" · ")}</span>
        </span>
      </div>
      {ready
        ? <div ref={body}><CollectionPicker choice={choice} none={none} onEnter={() => void add()} disabled={busy} blockedFor={blockedFor} /></div>
        : <div><p role="alert">Couldn’t load your collections.</p><Button size="sm" onClick={() => void loadCollections()}>Try again</Button></div>}
      <Field label="Your note (optional)" value={note} onInput={(v) => setNote(v.slice(0, NOTE_MAX))} onEnter={() => void add()} disabled={busy} />
      {problem && <ErrorNote error={problem} />}
    </Dialog>
  );
}
