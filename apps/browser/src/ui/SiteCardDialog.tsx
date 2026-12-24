// Live cards for websites (Labs): the dialog where a person makes a card for the site in front, or changes the one it has. They
// click parts of the page (siteCardEdit.ts), name them, and see the card filled from the open page, drawn as the sidebar draws it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, IconButton, PageCopyView, Segmented, Select, Toggle, WidgetBody, copyText, useKeepFocus, type WgData } from "@mini/kit";
import { MAX_PARTS, READY_KINDS, READY_WORDS, SAY, answerFor, type CardAnswer, type SiteCard } from "../core/siteCards";
import { quietToast } from "../live";
import { mini } from "../mini";
import {
  addPart, cardDraft, cardPicking, closeCardDraft, describeAsk, draftCard, dropPart, labelPart, lookCard, nameCard, placeCard, removeDraftCard, saveCardDraft, startCardDraft, whereChoices,
  type AddOutcome, type CardDraft, type Where,
} from "../siteCardEdit";
import { cardIncoming, openCardFile, saveCardFile } from "../siteCardFile";
import { startParts } from "../cardParts";
import { loadOffers, offers, setAgentPicks, setOffersOn } from "../cardOffer";
import { copyPage, readPage, removeSiteCard, setAwakeSite, setReadyCard, siteCards } from "../siteCards";
import { useOcclusion } from "../tabActions";
import { SiteCardFileDialog } from "./SiteCardFileDialog";
import { useFocusBack } from "./focusFell";
import "./SiteCardDialog.css";

/** How often the preview reads the page again while the dialog is open. */
const PREVIEW_MS = 3000;

function tellAdd(o: AddOutcome): void {
  if (o === "unavailable") mini.ui.toastError("Mini couldn't read this page. Wait for it to load, then try again.");
  else if (o === "typed") quietToast("A card can't show a box people type in. Pick something the page shows.");
  else if (o === "empty") quietToast("That part has no words to show. Try a part around it.");
  else if (o === "same") quietToast("That part is on the card already.");
  else if (o === "full") quietToast(`A card shows up to ${MAX_PARTS} parts.`);
}

/** It steps aside while the person chooses on the page or looks at another tab, and comes back with the draft as it was. */
export function SiteCardDialog({ front }: { front: string | undefined }) {
  useEffect(() => startCardDraft(), []);
  const draft = cardDraft.value;
  // A card from a file is looked at on its own: it covers the list it was opened from, which is there again after.
  if (cardIncoming.value) return <SiteCardFileDialog front={front} />;
  if (!draft || cardPicking.value || draft.tabId !== front) return null;
  return <Editor draft={draft} />;
}

/** What is said of a card made of parts picked on the page. */
export function pickedNote(d: Pick<CardDraft, "picked" | "want" | "id">): string {
  const p = d.picked, want = d.want?.trim();
  const how = p?.by === "agent" ? `The agent chose this from the parts you picked${want ? `, for “${want}”` : ""}.`
    : p?.by === "fallback" ? "The agent didn't choose, so these are the parts as you picked them."
    : d.id ? "The parts you picked are on this page's card." : "These are the parts you picked.";
  const left = p?.left ? ` ${p.left === 1 ? "One part" : `${p.left} parts`} didn't fit: a card shows up to ${MAX_PARTS}.` : "";
  return `${how}${left} Check the card, then save it.`;
}

/** What the card would show now, read from the open page and again every few seconds. */
function usePreview(draft: CardDraft): CardAnswer | null | "reading" {
  const [seen, setSeen] = useState<CardAnswer | null | "reading">("reading");
  const now = useRef(draft);
  now.current = draft;
  // Names change at once from what was read; only other places need another look at the page.
  const places = draft.parts.map((p) => p.id).join();
  const names = JSON.stringify([draft.name, draft.parts.map((p) => p.label)]);
  const last = useRef<Awaited<ReturnType<typeof readPage>>>(null);
  const copies = useRef<Awaited<ReturnType<typeof copyPage>>>([]);
  const show = () => {
    const d = now.current, read = last.current;
    if (!read) { setSeen(null); return; }
    const said = answerFor(d.url, siteCards.peek(), read, d.parts.length ? { schema: "mini.siteCard/v1", id: "draft", at: 0, name: d.name || d.host, match: { host: d.host }, parts: d.parts } : null, Date.now());
    if (!copies.current.length) setSeen(said);
    else setSeen({ ...(said?.state === "live" ? said : { state: "live" as const, name: d.name || d.host, at: Date.now(), data: { kind: "list" as const, items: [] } }), copies: copies.current });
  };
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const d = now.current;
      const [read, looks] = await Promise.all([readPage(d.tabId, d.parts).catch(() => null), d.look === "page" && d.parts.length ? copyPage(d.tabId, d.parts).catch(() => []) : []]);
      if (!live) return;
      copies.current = looks;
      if (read || !last.current) last.current = read;
      show();
      timer = setTimeout(() => void look(), PREVIEW_MS);
    };
    last.current = null; copies.current = [];
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [draft.tabId, places, draft.look]);
  useEffect(() => { if (last.current) show(); }, [names]);
  return seen;
}

function Preview({ draft }: { draft: CardDraft }) {
  const a = usePreview(draft);
  const own = draft.parts.length > 0;
  return (
    <section class="sc-preview" data-wide={own && draft.look === "page" ? "" : undefined} aria-label="Preview of the card">
      {a === "reading" ? <p class="sc-say">Reading the page…</p>
        : !a ? <p class="sc-say">{own ? "Mini couldn't read the page just now." : "Pick parts of the page and they show here."}</p>
        : <>
          <strong class="sc-name">{a.name}</strong>
          {a.state === "say" ? <p class="sc-say">{a.note === SAY.changed ? "None of these parts are on this page." : a.note}</p>
            : a.copies?.length ? a.copies.map((c, i) => <PageCopyView key={i} copy={c} width={304} height={220} label={copyText(c.root)} />)
            : <WidgetBody data={a.data as WgData} size="m" rows={5} />}
          {!own && <p class="sc-say">Ready-made. Add a part to make your own card in its place.</p>}
        </>}
    </section>
  );
}

function Editor({ draft }: { draft: CardDraft }) {
  useOcclusion(true, "site-card");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  // A part, a card or a question that goes takes its button with it: the keyboard goes on beside it.
  const body = useRef<HTMLDivElement>(null);
  useKeepFocus(body);
  const [error, setError] = useState("");
  const [dropping, setDropping] = useState(false);
  const [allowing, setAllowing] = useState(false);
  const [want, setWant] = useState(draft.want ?? "");
  useEffect(() => { void loadOffers(); }, []);
  const saved = siteCards.value, others = saved.cards.filter((c) => c.id !== draft.id);
  const awake = saved.awake ?? [], elsewhere = awake.filter((h) => h !== draft.host);
  const choices = whereChoices(draft.url);
  const words: Record<Where, string> = { similar: "Pages like this one", page: "Only this page", site: `All of ${draft.host}` };
  const full = draft.parts.length >= MAX_PARTS;
  const ready = !!draftCard(draft, 1);

  const close = () => {
    if (busy) return;
    // Picked parts are work: ask once before they go.
    if (draft.changed && draft.parts.length && !dropping) { setDropping(true); return; }
    closeCardDraft();
  };
  /** Pick on the page itself, several at once, with the words typed here in the bar's box (cardParts.ts). */
  const pickOnPage = async () => {
    const words = want;
    closeCardDraft();
    if (!(await startParts(draft.tabId, { want: words }).catch(() => false))) mini.ui.toastError("Mini couldn't read this page. Wait for it to load, then try again.");
  };
  const add = async () => { setDropping(false); tellAdd(await addPart().catch((): AddOutcome => "unavailable")); };
  const save = async () => {
    if (busy) return;
    setBusy(true); setError("");
    const r = await saveCardDraft().catch((): "failed" => "failed");
    setBusy(false);
    if (r === "saved") quietToast("Card saved. Rest the pointer on this tab in the sidebar to see it.");
    else setError(r === "incomplete" ? "Give the card a name and at least one part." : "The card couldn't be saved. Try again.");
  };
  const ask = async () => {
    if (busy || !want.trim()) return;
    setBusy(true); setError("");
    const sent = await mini.intents.send({ intent: "ask.agent", data: { prompt: describeAsk(draft, want) } }).then(() => true, () => false);
    setBusy(false);
    if (!sent) { setError("The Agent couldn't be opened. Try again."); return; }
    closeCardDraft();
    quietToast("Your words are in the Agent. Send them there, and the card opens here for you to check.");
  };
  const remove = async () => {
    if (busy) return;
    setBusy(true); setError("");
    const ok = await removeDraftCard().catch(() => false);
    setBusy(false);
    if (ok) quietToast("Card removed."); else setError("The card couldn't be removed. Try again.");
  };
  const picker = useRef<HTMLInputElement>(null);
  const take = async (f: File | undefined) => { setError(""); if (f) setError((await openCardFile(f)) ?? ""); };
  const share = (c: SiteCard) => { if (saveCardFile(c)) quietToast("Card saved as a file. It holds the site and the parts, and nothing the page says."); else setError("The file couldn't be saved here."); };
  const quietly = async (p: Promise<boolean>) => { if (!(await p.catch(() => false))) mini.ui.toastError("That couldn't be saved. Try again."); };

  return (
    <Dialog title={`Live card for ${draft.host}`} sub="It shows when you rest the pointer on this site's tab in the sidebar." width={480} onClose={close}
      footer={dropping ? <>
        <span class="sc-ask" role="status">Close without saving this card?</span>
        <Button onClick={() => setDropping(false)}>Keep editing</Button>
        <Button kind="danger" onClick={closeCardDraft}>Close without saving</Button>
      </> : <>
        {draft.id && <Button kind="ghost" onClick={remove} disabled={busy}>Remove card</Button>}
        {draft.id && !draft.changed && <Button kind="ghost" onClick={() => { const c = saved.cards.find((x) => x.id === draft.id); if (c) share(c); }} disabled={busy}>Save as a file</Button>}
        <span style={{ flex: 1 }} />
        <Button onClick={close} disabled={busy}>Cancel</Button>
        {draft.parts.length === 0 ? <Button kind="primary" onClick={() => void pickOnPage()} disabled={busy}>Pick parts of the page</Button> : <Button kind="primary" onClick={save} disabled={busy || !ready}>Save card</Button>}
      </>}>
      <div ref={body} class="sc">
        <Preview draft={draft} />
        {draft.suggested && <p class="sc-note"><Icon name={draft.suggested === "mini" ? "eye" : "agent"} size={13} /> {draft.suggested === "mini" ? "Mini" : "The agent"} suggested this card. Check it, then save it or close it.</p>}
        {draft.picked && <p class="sc-note" role={draft.picked.by === "fallback" ? "status" : undefined}><Icon name={draft.picked.by === "agent" ? "agent" : "eye"} size={13} /> {pickedNote(draft)}</p>}
        {draft.parts.length > 0 && <>
          <Segmented kind="choice" label="How it looks" value={draft.look} onChange={lookCard} items={[{ value: "page", label: "As on the page" }, { value: "facts", label: "Only the facts" }]} />
          <Field label="Card name" value={draft.name} onInput={nameCard} disabled={busy} />
          <fieldset class="sc-parts">
            <legend class="lbl">Parts of the page</legend>
            {draft.parts.map((p, i) => (
              <div class="sc-part" key={p.id}>
                <Field ariaLabel={`Name of part ${i + 1}`} placeholder="Name this part, like Price" value={p.label} onInput={(v) => labelPart(p.id, v)} disabled={busy} />
                <IconButton icon="x" label={`Remove ${p.label || `part ${i + 1}`}`} onClick={() => dropPart(p.id)} disabled={busy} />
              </div>
            ))}
            {!full && <Button icon="plus" onClick={add} disabled={busy}>Pick another part</Button>}
          </fieldset>
          {choices.length > 1 && <Select label="Show it on" value={draft.where} onChange={placeCard} disabled={busy}
            options={choices.map((c) => ({ value: c.value, label: c.value === "similar" && c.path ? `${words.similar} (${c.path})` : words[c.value] }))} />}
        </>}
        {(draft.parts.length > 0 || awake.includes(draft.host)) && <div class="sc-awake">
          <div class="sc-row"><span class="sc-line"><strong>Refresh while the tab is asleep</strong><span>{awake.includes(draft.host) ? `Allowed for ${draft.host}` : "Off. The card shows what the page said last."}</span></span>
            <Toggle on={awake.includes(draft.host)} label="Refresh while the tab is asleep" onChange={(on) => { if (on) setAllowing(true); else { setAllowing(false); void quietly(setAwakeSite(draft.host, false)); } }} /></div>
          {allowing && !awake.includes(draft.host) && <div class="sc-allow" role="group" aria-label={`Let cards open ${draft.host} in the background?`}>
            <strong>Let cards open {draft.host} in the background?</strong>
            <p>While you look at its card, Mini opens this tab's page for a moment, without sound, signed in as you are there. The site sees a visit, as if you had opened the tab. It opens no other page, and closes it again after about half a minute.</p>
            <div class="sc-row"><span style={{ flex: 1 }} /><Button onClick={() => setAllowing(false)}>Not now</Button><Button onClick={() => { setAllowing(false); void quietly(setAwakeSite(draft.host, true)); }}>Allow {draft.host}</Button></div>
          </div>}
        </div>}
        {draft.parts.length === 0 && !draft.id && <div class="sc-want">
          <Field label="Or say what you want on it" placeholder="Order status and delivery day" value={want} onInput={setWant} disabled={busy} />
          <Button icon="agent" onClick={ask} disabled={busy || !want.trim()}>Ask the agent</Button>
        </div>}
        <div class="sc-row"><span class="sc-line"><strong>Let Mini suggest cards</strong><span>For a page you keep checking, once a day at most</span></span>
          <Toggle on={!offers.value.off} label="Let Mini suggest cards" onChange={(on) => void quietly(setOffersOn(on))} /></div>
        {!offers.value.off && <div class="sc-row"><span class="sc-line"><strong>Let Mini's agent pick what they show</strong><span>{offers.value.agent ? "On. The agent reads parts of the page without asking you each time" : "Off. Mini picks on this device"}</span></span>
          <Toggle on={!!offers.value.agent} label="Let Mini's agent pick what they show" onChange={(on) => void quietly(setAgentPicks(on))} /></div>}
        {!offers.value.off && <p class="sc-note"><Icon name="agent" size={13} /> With this on, Mini sends the site, the page's title and the words of up to 20 parts of the page to the Agent's model, once a day at most, just before it suggests a card. It uses some of your usage, and the chat stays in the Agent. What you type, private tabs, sign-in pages, and the bank, health and mail sites Mini knows are never sent.</p>}
        <p class="sc-note"><Icon name="shield" size={13} /> What the card reads stays on this device. It can't press anything or read what you type.</p>
        <details class="sc-more">
          <summary>Your other cards and ready-made ones</summary>
          {others.length > 0 && <ul class="sc-list" aria-label="Your other cards">
            {others.map((c) => <li key={c.id}><span class="sc-line"><strong>{c.name}</strong><span>{c.match.host}{c.match.path ?? ""}{c.from === "file" ? " · from a file" : ""}</span></span><IconButton icon="download" label={`Save the card ${c.name} as a file`} onClick={() => share(c)} /><IconButton icon="x" label={`Remove the card ${c.name}`} onClick={() => void quietly(removeSiteCard(c.id))} /></li>)}
          </ul>}
          <div class="sc-take">
            <Button size="sm" onClick={() => picker.current?.click()}>Add a card from a file…</Button>
            <input ref={picker} class="sc-file" type="file" accept=".json,application/json" tabIndex={-1} aria-hidden="true" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; void take(f); }} />
          </div>
          {elsewhere.length > 0 && <ul class="sc-list" aria-label="Sites that cards may open in the background">
            {elsewhere.map((h) => <li key={h}><span class="sc-line"><strong>{h}</strong><span>Cards may open it while its tab is asleep</span></span><IconButton icon="x" label={`Stop opening ${h} in the background`} onClick={() => void quietly(setAwakeSite(h, false))} /></li>)}
          </ul>}
          <ul class="sc-list" aria-label="Ready-made cards">
            {READY_KINDS.map((k) => <li key={k}><span class="sc-line"><strong>{READY_WORDS[k].name}</strong><span>{READY_WORDS[k].on}</span></span><Toggle on={!saved.off.includes(k)} label={`${READY_WORDS[k].name} card`} onChange={(on) => void quietly(setReadyCard(k, on))} /></li>)}
          </ul>
        </details>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
