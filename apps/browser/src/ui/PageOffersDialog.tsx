// "Use what's on this page" (Labs): what Mini recognised on the page, each thing with one button that hands it to the app that keeps
// such things. The panel is about the page as it was read: when that page changes or closes, it says so and offers nothing from it any
// more. A row has its button only when an app here takes it; Copy is always there, and is all a private tab gets.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Icon, IconButton, type IconName } from "@mini/kit";
import { copyText } from "../clipboard";
import { OFFER_LIMITS, detailLines, matches, offerText, type Offer, type OfferKind, type OfferPage } from "../core/pageOffers";
import { pickColumns, toHtml, toMarkdown, toTsv } from "../core/tableExport";
import { citedHighlightsOf } from "../core/kinCited";
import { capturePageActionSource, isCurrentPageActionSource, type PageActionSource } from "../integrations";
import { quietToast } from "../live";
import { offersOn, offersTab } from "../offersOpen";
import { handOn, keepersHere, readPageOffers, type Keeper, type OffersRead } from "../pageOffers";
import { copyTable } from "../pageTables";
import { activeTab, tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { highlightsToNotes, NOTES_SHEET_MAX } from "./Highlights";
import { ListFilterField } from "./ListFilterField";
import "./PageOffersDialog.css";

const TITLE = "Use what's on this page";
const LOOKS_FOR = "Mini looks for events, recipes, people and businesses, addresses and tables.";
/** With more rows than this, a field narrows the list. */
const FILTER_FROM = 8;

const SAYS = {
  reading: { kind: "loading", title: "Reading this page…" },
  loading: { kind: "empty", title: "This page is still loading", body: "Wait until it has finished, then try again.", again: "Try again" },
  failed: { kind: "empty", title: "Mini couldn't read this page", body: "Try again in a moment. Some pages can't be read.", again: "Try again" },
  changed: { kind: "empty", title: "This page has changed", body: "What was listed here was from the page as it was before. Read it again to see what it has now.", again: "Read again" },
  gone: { kind: "empty", title: "This page is closed", body: "Open it again to use what is on it." },
  none: { kind: "empty", title: "Nothing on this page that Mini can hand on", body: `${LOOKS_FOR} Some pages show theirs only after you scroll to them.`, again: "Look again" },
} as const;

const KINDS: Record<OfferKind, { icon: IconName; heading: string; button: string }> = {
  recipe: { icon: "book", heading: "Recipe", button: "Save as a dish" },
  event: { icon: "cal", heading: "Events", button: "Add to schedule" },
  contact: { icon: "user", heading: "People and businesses", button: "Add to People" },
  place: { icon: "map", heading: "Places", button: "Add to a trip" },
  table: { icon: "grid", heading: "Tables", button: "Save to Notes" },
};
const ORDER: readonly OfferKind[] = ["recipe", "event", "contact", "place", "table"];

export function PageOffersDialog() {
  const tabId = offersTab.value;
  return tabId && offersOn.value ? <Panel key={tabId} tabId={tabId} /> : null;
}

const close = () => { offersTab.value = null; };

function Panel({ tabId }: { tabId: string }) {
  useOcclusion(true, "page-offers");
  const [read, setRead] = useState<OffersRead | { state: "reading" }>({ state: "reading" });
  const [here, setHere] = useState<ReadonlySet<Keeper>>(new Set());
  // Each reading has a number: an answer to an earlier one is dropped.
  const asked = useRef(0);
  const start = () => {
    const mine = ++asked.current;
    setRead({ state: "reading" });
    // The rows come up with their buttons, not before them.
    void Promise.all([readPageOffers(tabId), keepersHere()]).then(([r, k]) => { if (asked.current === mine) { setHere(k); setRead(r); } });
  };
  useEffect(() => { start(); return () => { asked.current++; }; }, []);

  // Read while drawing, so a page that moves on takes its things off the panel at once; the effect makes that final.
  const now: OffersRead | { state: "reading" } = read.state !== "ready" || isCurrentPageActionSource(read.source) ? read : { state: capturePageActionSource(tabId) ? "changed" : "gone" };
  useEffect(() => { if (now !== read) setRead(now); }, [now.state]);
  const front = activeTab.value?.id === tabId, tab = tabs.value.tabs.find((t) => t.id === tabId), taken = !!tab?.agent;
  useEffect(() => {
    if ((front || !tab) && !taken) return;
    close();
    quietToast(taken ? "The list was closed because an agent is using this tab." : "The list was closed because another tab is in front.");
  }, [front, !tab, taken]);

  if (now.state === "ready" && now.offers.length) return <Offers key={asked.current} source={now.source} page={now.page} offers={now.offers} more={now.more} here={here} onChanged={() => setRead({ state: "changed" })} />;
  const says = SAYS[now.state === "ready" ? "none" : now.state];
  return (
    <Dialog title={TITLE} width={560} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <EmptyPanel key={now.state} size="compact" kind={says.kind} announce title={says.title} icon={null} body={"body" in says ? says.body : undefined}
        action={"again" in says ? { label: says.again, onClick: start } : undefined} />
    </Dialog>
  );
}

function Offers({ source, page, offers, more, here, onChanged }: { source: PageActionSource; page: OfferPage; offers: Offer[]; more: number; here: ReadonlySet<Keeper>; onChanged(): void }) {
  const [typed, setTyped] = useState(""), [said, setSaid] = useState(""), [now] = useState(() => Date.now());
  /** No app took it when it was sent: from then on such rows can only be copied. */
  const [nobody, setNobody] = useState<ReadonlySet<Keeper>>(new Set());
  const [busy, setBusy] = useState(false);
  const can = (k: Keeper) => !source.private && here.has(k) && !nobody.has(k);
  const found = typed.trim() ? offers.filter((o) => matches(o, typed, now)) : offers;
  const isPast = (o: Offer) => o.kind === "event" && !!o.past, past = found.filter(isPast);

  const copy = async (o: Offer) => {
    const all = o.kind === "table" ? pickColumns(o.table, o.table.columns.map(() => true)) : null;
    const ok = o.kind === "table" ? !!all && await copyTable(toTsv(all), toHtml(all)) : await copyText(offerText(o, page, now));
    setSaid(ok ? `Copied “${o.title}”.` : "Mini couldn't copy it. Try again.");
  };
  const send = async (o: Offer, as: "own" | "place") => {
    if (busy) return;
    setSaid("");
    if (o.kind === "table") {
      if (!isCurrentPageActionSource(source)) { onChanged(); return; }
      saveTable(o.title, toMarkdown(pickColumns(o.table, o.table.columns.map(() => true))), page, source);
      return;
    }
    setBusy(true);
    const r = await handOn(source, page, o, as);
    setBusy(false);
    if (r === "changed") onChanged();
    else if (r === "none") { setNobody((was) => new Set([...was, as === "place" ? "trip" : o.kind])); setSaid("No app here takes this yet. You can copy it instead."); }
    else if (r === "failed") setSaid("Mini couldn't hand this on. Try again, or copy it.");
    else if (r === "sent") setSaid(`Handed on: “${o.title}”. It is saved once you save it there.`);
  };

  const row = (o: Offer, i: number) => {
    const k = KINDS[o.kind], off = o.kind === "event" && o.status === "cancelled";
    return (
      <li key={i} class="po-row">
        <span class="po-icon" aria-hidden="true"><Icon name={k.icon} size={16} /></span>
        <div class="po-words"><strong>{o.title}</strong>{detailLines(o, now).map((l, n) => <span key={n}>{l}</span>)}</div>
        <div class="po-acts">
          {can(o.kind) && !off && <Button size="sm" onClick={() => void send(o, "own")} disabled={busy} label={`${k.button}: ${o.title}`}>{k.button}</Button>}
          {o.kind === "contact" && o.address && can("trip") && <Button size="sm" kind="ghost" onClick={() => void send(o, "place")} disabled={busy} label={`${KINDS.place.button}: ${o.title}`}>{KINDS.place.button}</Button>}
          {can(o.kind) && !off ? <IconButton icon="copy" label={`Copy ${o.title}`} onClick={() => void copy(o)} /> : <Button size="sm" onClick={() => void copy(o)} label={`Copy ${o.title}`}>Copy</Button>}
        </div>
      </li>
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
      {found.length ? ORDER.map(group) : <p class="po-note">Nothing in this list has those words.</p>}
    </Dialog>
  );
}

/** Notes' own sheet, as "Save table to Notes" in Reader opens it: the person looks it over and presses Save there. */
function saveTable(name: string, markdown: string, page: OfferPage, source: PageActionSource): void {
  const tab = tabs.peek().tabs.find((t) => t.id === source.tabId), rows = markdown.trimEnd().split("\n");
  let text = `**${name.replace(/[\\`*_[\]<>|~]/g, "\\$&")}**\n\n`, n = 0;
  while (n < rows.length && text.length + (rows[n] ?? "").length + 1 <= NOTES_SHEET_MAX) text += `${rows[n++]}\n`;
  const ok = highlightsToNotes({ title: page.title || name, markdown: text, ...(page.url ? { url: page.url } : {}), private: source.private, kin: citedHighlightsOf(tab, source.url, source.private) });
  if (ok && n < rows.length) quietToast(`Notes got the start of this table. ${rows.length - n} rows didn't fit.`);
}
