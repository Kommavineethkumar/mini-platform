// "Add from this page": what Mini recognised on the page, when that is more than one thing (pageAdd.ts goes straight to the form of
// a single one). Dates and a booking are for everyone, the other kinds come with the Labs switch. Each thing with one button that hands it to the app that keeps
// such things. The panel is about the page as it was read: when that page changes or closes, it says so and offers nothing from it any
// more. A row has its button only when an app here takes it; Copy is always there, and is all a private tab gets.
// A row that was handed on says which app opened with it, and no more: whether it was saved there is not known here.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { TASK_LINK_ICON, TASK_LINK_LABEL } from "@mini/sdk/taskLink";
import { Button, Dialog, EmptyPanel, Icon, IconButton, type IconName } from "@mini/kit";
import { copyText } from "../clipboard";
import { bookingSaid } from "../core/pageAdd";
import { OFFER_LIMITS, detailLines, matches, offerText, type Offer, type OfferKind, type OfferPage } from "../core/pageOffers";
import { pickColumns, toHtml, toMarkdown, toTsv } from "../core/tableExport";
import { citedHighlightsOf } from "../core/kinCited";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { handed, offersOn, offersTab } from "../offersOpen";
import { handHeld, looksFor, readPage, type PageRead } from "../pageAdd";
import { NOBODY, handOn, keepersHere, type HandAs, type Here, type Keeper } from "../pageOffers";
import { copyTable } from "../pageTables";
import { activeTab, tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { highlightsToNotes, NOTES_SHEET_MAX } from "./Highlights";
import { ListFilterField } from "./ListFilterField";
import "./PageOffersDialog.css";

const TITLE = "Add from this page";
/** With more rows than this, a field narrows the list. */
const FILTER_FROM = 8;

const SAYS = {
  reading: { kind: "loading", title: "Reading this page…" },
  loading: { kind: "empty", title: "This page is still loading", body: "Wait until it has finished, then try again.", again: "Try again" },
  failed: { kind: "empty", title: "Mini couldn't read this page", body: "Try again in a moment. Some pages can't be read.", again: "Try again" },
  changed: { kind: "empty", title: "This page has changed", body: "What was listed here was from the page as it was before. Read it again to see what it has now.", again: "Read again" },
  gone: { kind: "empty", title: "This page is closed", body: "Open it again to use what is on it." },
  none: { kind: "empty", title: "Nothing on this page that Mini can hand on", body: "Some pages show theirs only after you scroll to them.", again: "Look again" },
} as const;

const KINDS: Record<OfferKind, { icon: IconName; heading: string; button: string }> = {
  recipe: { icon: "book", heading: "Recipe", button: "Save as a dish" },
  event: { icon: "cal", heading: "Events", button: "Add to schedule" },
  contact: { icon: "user", heading: "People and businesses", button: "Add to People" },
  place: { icon: "map", heading: "Places", button: "Add to a trip" },
  bill: { icon: "file", heading: "Bill or subscription", button: "Add to Bills" },
  table: { icon: "grid", heading: "Tables", button: "Open in Tables" },
};
/** The two rows that take the page as a whole: all its days at once, to tick in Schedule, and a booking with all its legs. */
const WHOLE = {
  dates: { app: "dev.mini.schedule", icon: "cal", heading: "Dates", button: "Choose dates", title: "Dates on this page" },
  booking: { app: "dev.mini.trips", icon: "map", heading: "Booking", button: "Add to a trip", title: "A booking" },
} as const;
type Whole = keyof typeof WHOLE;
const TO_NOTES = "Save to Notes";
/** Which app each press is for, as `keepersHere` knows them. */
const keeperOf = (o: Offer, as: HandAs): Keeper => (as === "task" ? "task" : as === "place" ? "trip" : o.kind);
const ORDER: readonly OfferKind[] = ["recipe", "event", "bill", "contact", "place", "table"];

export function PageOffersDialog() {
  const tabId = offersTab.value;
  // Turning the Labs switch changes what may be listed, so the page is read anew.
  return tabId ? <Panel key={`${tabId}:${offersOn.value}`} tabId={tabId} /> : null;
}

/** No more than is known: an app that opened its form may still be closed without saving. */
const WENT: Record<"opened" | "waits" | "sent", (app: string | undefined) => string> = {
  opened: (app) => (app ? `Opened in ${app}` : "Opened"),
  waits: () => "Waiting for your yes in Requests",
  sent: (app) => (app ? `Sent to ${app}` : "Sent"),
};

const close = () => { offersTab.value = null; };

function Panel({ tabId }: { tabId: string }) {
  useOcclusion(true, "page-offers");
  const [first] = useState(() => { const l = handed.list; handed.list = undefined; return l?.read.source.tabId === tabId ? l : undefined; });
  const [read, setRead] = useState<PageRead | { state: "reading" }>(() => first?.read ?? { state: "reading" });
  const [here, setHere] = useState<Here>(first?.here ?? NOBODY);
  // Each reading has a number: an answer to an earlier one is dropped.
  const asked = useRef(0);
  const start = () => {
    const mine = ++asked.current;
    setRead({ state: "reading" });
    // The rows come up with their buttons, not before them.
    void Promise.all([readPage(tabId), keepersHere()]).then(([r, k]) => { if (asked.current === mine) { setHere(k); setRead(r); } });
  };
  useEffect(() => { if (!first) start(); return () => { asked.current++; }; }, []);

  // Read while drawing, so a page that moves on takes its things off the panel at once; the effect makes that final.
  const now: PageRead | { state: "reading" } = read.state !== "ready" || isCurrentPageActionSource(read.source) ? read : { state: capturePageActionSource(tabId) ? "changed" : "gone" };
  useEffect(() => { if (now !== read) setRead(now); }, [now.state]);
  const front = activeTab.value?.id === tabId, tab = tabs.value.tabs.find((t) => t.id === tabId), taken = !!tab?.agent;
  useEffect(() => {
    if ((front || !tab) && !taken) return;
    close();
    quietToast(taken ? "The list was closed because an agent is using this tab." : "The list was closed because another tab is in front.");
  }, [front, !tab, taken]);

  if (now.state === "ready" && (now.offers.length || now.dates || now.booking)) return <Offers key={asked.current} read={now} here={here} onChanged={() => setRead({ state: "changed" })} />;
  const state = now.state === "ready" ? "none" : now.state, says = SAYS[state];
  return (
    <Dialog title={TITLE} width={560} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <EmptyPanel key={now.state} size="compact" kind={says.kind} announce title={says.title} icon={null} body={"body" in says ? (state === "none" ? `${looksFor(tabId)} ${says.body}` : says.body) : undefined}
        action={"again" in says ? { label: says.again, onClick: start } : undefined} />
    </Dialog>
  );
}

function Offers({ read, here, onChanged }: { read: PageRead & { state: "ready" }; here: Here; onChanged(): void }) {
  const { source, page, offers, more } = read;
  const [typed, setTyped] = useState(""), [said, setSaid] = useState(""), [now] = useState(() => Date.now());
  /** No app took it when it was sent: from then on such rows can only be copied. */
  const [nobody, setNobody] = useState<ReadonlySet<Keeper>>(new Set());
  const [busy, setBusy] = useState(false);
  /** Where each row went, in a few words: the person sees at a glance what is done. */
  const [went, setWent] = useState<ReadonlyMap<Offer | Whole, string>>(new Map());
  const can = (k: Keeper) => !source.private && here.takes.has(k) && !nobody.has(k);
  const found = typed.trim() ? offers.filter((o) => matches(o, typed, now)) : offers;
  const isPast = (o: Offer) => o.kind === "event" && !!o.past, past = found.filter(isPast);

  const copy = async (o: Offer) => {
    const all = o.kind === "table" ? pickColumns(o.table, o.table.columns.map(() => true)) : null;
    const ok = o.kind === "table" ? !!all && await copyTable(toTsv(all), toHtml(all)) : await copyText(offerText(o, page, now));
    setSaid(ok ? `Copied “${o.title}”.` : "Mini couldn't copy it. Try again.");
  };
  const settle = (o: Offer | Whole, line: string, words: string) => { setWent((was) => new Map(was).set(o, line)); setSaid(words); };
  const send = async (o: Offer, as: HandAs = "own") => {
    if (busy) return;
    setSaid(""); setBusy(true);
    const r = await handOn(source, page, o, as);
    setBusy(false);
    if (r.did === "opened" || r.did === "waits" || r.did === "sent") {
      const app = here.names.get(r.app);
      settle(o, WENT[r.did](app), r.did === "opened" ? `Finish there to keep “${o.title}”.` : "");
    } else if (r.did === "changed") onChanged();
    else if (r.did === "none") { setNobody((was) => new Set([...was, keeperOf(o, as)])); setSaid("No app here takes this yet. You can copy it instead."); }
    else if (r.did === "big") setSaid("This table is too big to hand over. Use “Get a table from this page…” to save it as CSV.");
    else if (r.did === "failed") setSaid("Mini couldn't hand this on. Try again, or copy it.");
  };
  const sendWhole = async (k: Whole) => {
    if (busy) return;
    const what = k === "dates" ? read.dates && { dates: read.dates } : read.booking && { booking: read.booking };
    if (!what) return;
    setSaid(""); setBusy(true);
    const did = await handHeld(source, what);
    setBusy(false);
    if (did === "changed") onChanged();
    else if (did === "sent") settle(k, WENT.opened(here.names.get(WHOLE[k].app)), k === "dates" ? "Tick the ones you want there." : "Finish there to keep the booking.");
  };
  const note = (o: Offer) => {
    if (o.kind !== "table" || busy) return;
    if (!isCurrentPageActionSource(source)) { onChanged(); return; }
    if (saveTable(o.title, toMarkdown(pickColumns(o.table, o.table.columns.map(() => true))), page, source)) settle(o, WENT.opened("Notes"), `Finish there to keep “${o.title}”.`);
  };

  const row = (o: Offer, i: number) => {
    const k = KINDS[o.kind], off = o.kind === "event" && o.status === "cancelled", own = can(o.kind) && !off, line = went.get(o);
    // A second way gets the row's button where the first has no app here. Once a row went, its button rests; it can be pressed again.
    const rest = line ? "ghost" : undefined, notes = o.kind === "table" && can("note"), trip = o.kind === "contact" && !!o.address && can("trip");
    return (
      <li key={i} class="po-row" data-went={line ? "" : undefined}>
        <span class="po-icon" aria-hidden="true"><Icon name={k.icon} size={16} /></span>
        <div class="po-words"><strong>{o.title}</strong>{detailLines(o, now).map((l, n) => <span key={n}>{l}</span>)}
          {line && <span class="po-went"><Icon name="check" size={14} />{line}</span>}</div>
        <div class="po-acts">
          {own && <Button size="sm" kind={rest} onClick={() => void send(o)} disabled={busy} label={`${k.button}: ${o.title}`}>{k.button}</Button>}
          {notes && <Button size="sm" kind={own ? "ghost" : rest} onClick={() => note(o)} disabled={busy} label={`${TO_NOTES}: ${o.title}`}>{TO_NOTES}</Button>}
          {trip && <Button size="sm" kind={own ? "ghost" : rest} onClick={() => void send(o, "place")} disabled={busy} label={`${KINDS.place.button}: ${o.title}`}>{KINDS.place.button}</Button>}
          {o.kind === "event" && !off && can("task") && <IconButton icon={TASK_LINK_ICON} label={`${TASK_LINK_LABEL} ${o.title}`} title={TASK_LINK_LABEL} onClick={() => void send(o, "task")} disabled={busy} />}
          {own || notes || trip ? <IconButton icon="copy" label={`Copy ${o.title}`} onClick={() => void copy(o)} /> : <Button size="sm" onClick={() => void copy(o)} label={`Copy ${o.title}`}>Copy</Button>}
        </div>
      </li>
    );
  };
  /** The page as a whole. It has no Copy: what it holds is on the page as it stands. */
  const whole = (k: Whole): ComponentChildren => {
    const w = WHOLE[k], line = went.get(k), names = read.booking ? bookingSaid(read.booking) : "", title = k === "booking" && names ? names : w.title;
    if (!read[k] || typed.trim()) return null;
    return (
      <section key={k} class="po-group" aria-label={w.heading}>
        <h3>{w.heading}</h3>
        <ul><li class="po-row" data-went={line ? "" : undefined}>
          <span class="po-icon" aria-hidden="true"><Icon name={w.icon} size={16} /></span>
          <div class="po-words"><strong>{title}</strong><span>{k === "dates" ? read.datesOf : names ? "Check it in Trips before it is added." : "Mini fills in what it can read. Check it in Trips."}</span>
            {line && <span class="po-went"><Icon name="check" size={14} />{line}</span>}</div>
          <div class="po-acts"><Button size="sm" kind={line ? "ghost" : undefined} onClick={() => void sendWhole(k)} disabled={busy} label={`${w.button}: ${title}`}>{w.button}</Button></div>
        </li></ul>
      </section>
    );
  };
  const group = (kind: OfferKind): ComponentChildren => {
    const rows = found.filter((o) => o.kind === kind && !isPast(o)), over = kind === "event" ? past : [];
    if (!rows.length && !over.length) return null;
    const heading = kind === "recipe" && rows.length > 1 ? "Recipes" : kind === "event" && rows.length + over.length === 1 ? "Event" : kind === "table" && rows.length === 1 ? "Table" : kind === "place" && rows.length === 1 ? "Place" : KINDS[kind].heading;
    return (
      <section key={kind} class="po-group" aria-label={heading}>
        <h3>{heading}</h3>
        {rows.length > 0 && <ul>{rows.map(row)}</ul>}
        {/* What is over stays out of the way, unless it is all there is or what the person is looking for. */}
        {over.length > 0 && <details class="po-past" open={!rows.length || !!typed.trim()}><summary>{`${over.length} ${over.length === 1 ? "event" : "events"} already over`}</summary><ul>{over.map(row)}</ul></details>}
        {kind === "event" && more > 0 && !typed.trim() && <p class="po-note">{`The next ${OFFER_LIMITS.events} are listed. The page has ${more} more.`}</p>}
      </section>
    );
  };

  return (
    <Dialog title={TITLE} width={560} onClose={close} class="po-dialog"
      sub={source.private ? "In a private tab you can copy these, but not send them to another app." : "Read on this device. Nothing is sent until you press a button."}
      footer={<><span class="po-said" role="status">{said}</span><Button onClick={close}>Close</Button></>}>
      {offers.length > FILTER_FROM && <ListFilterField value={typed} onInput={setTyped} label="Find something in this list" placeholder="Find something" count={typed.trim() ? `${found.length} of ${offers.length}` : undefined} />}
      {whole("booking")}{whole("dates")}
      {found.length ? ORDER.map(group) : offers.length > 0 && <p class="po-note">Nothing in this list has those words.</p>}
    </Dialog>
  );
}

/** Notes' own sheet, as "Save table to Notes" in Reader opens it: the person looks it over and presses Save there. */
function saveTable(name: string, markdown: string, page: OfferPage, source: PageActionSource): boolean {
  const tab = tabs.peek().tabs.find((t) => t.id === source.tabId), rows = markdown.trimEnd().split("\n");
  let text = `**${name.replace(/[\\`*_[\]<>|~]/g, "\\$&")}**\n\n`, n = 0;
  while (n < rows.length && text.length + (rows[n] ?? "").length + 1 <= NOTES_SHEET_MAX) text += `${rows[n++]}\n`;
  const ok = highlightsToNotes({ title: page.title || name, markdown: text, ...(page.url ? { url: page.url } : {}), private: source.private, kin: citedHighlightsOf(tab, source.url, source.private) });
  if (ok && n < rows.length) quietToast(`Notes got the start of this table. ${rows.length - n} rows didn't fit.`);
  return ok;
}
