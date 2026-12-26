// "Add this card?" (Labs, Live cards for websites): what a card from a file is for, before it is kept. It says the site, every part it
// reads and what it can't do, and draws the card filled in when the page in front is one of its pages.
import { useEffect, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Icon, PageCopyView, WidgetBody, copyText, type WgData } from "@mini/kit";
import { inPlaceOf, pagesOf } from "../core/siteCardFile";
import { SAY, answerFor, matchScore, NO_CARDS, type CardAnswer, type SiteCard } from "../core/siteCards";
import { quietToast } from "../live";
import { addIncoming, cardIncoming, dropIncoming } from "../siteCardFile";
import { copyPage, mayHaveCard, readPage, siteCards } from "../siteCards";
import { tabs } from "../state";
import { useOcclusion } from "../tabActions";
import { useFocusBack } from "./focusFell";
import "./SiteCardDialog.css";

export function SiteCardFileDialog({ front }: { front: string | undefined }) {
  const card = cardIncoming.value;
  return card ? <Review key={card.id} card={card} front={front} /> : null;
}

function Review({ card, front }: { card: SiteCard; front: string | undefined }) {
  useOcclusion(true, "site-card-file");
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const [error, setError] = useState("");
  const [seen, setSeen] = useState<CardAnswer | null | "unread">(null);
  const tab = tabs.value.tabs.find((t) => t.id === front);
  const here = !!tab && mayHaveCard(tab) && matchScore(card.match, tab.url) >= 0;
  useEffect(() => {
    if (!here || !front || !tab) { setSeen(null); return; }
    let live = true;
    void Promise.all([readPage(front, card.parts).catch(() => null), card.look === "page" ? copyPage(front, card.parts).catch(() => []) : []]).then(([read, copies]) => {
      if (!live) return;
      const said = read && answerFor(tab.url, NO_CARDS, read, card, Date.now());
      setSeen(said ? (said.state === "live" && copies.length ? { ...said, copies } : said) : "unread");
    });
    return () => { live = false; };
  }, [here, front, tab?.url, card.id]);
  const old = inPlaceOf(siteCards.value.cards, card);
  const add = async () => {
    if (busy) return;
    setBusy(true); setError("");
    const ok = await addIncoming().catch(() => false);
    setBusy(false);
    if (ok) quietToast(`Card added. Rest the pointer on a tab of ${card.match.host} to see it.`); else setError("The card couldn't be added. Try again.");
  };
  return (
    <Dialog title={`Add the card ${card.name}?`} sub="It came in a file, so someone else may have made it." width={440} onClose={() => { if (!busy) dropIncoming(); }}
      footer={<><span style={{ flex: 1 }} /><Button onClick={dropIncoming} disabled={busy}>Cancel</Button><Button kind="primary" onClick={add} disabled={busy}>Add card</Button></>}>
      <div class="sc">
        <section class="sc-preview" data-wide={card.look === "page" ? "" : undefined} aria-label="Preview of the card">
          <strong class="sc-name">{card.name}</strong>
          {!here ? <p class="sc-say">Open a page of {card.match.host} first to see it filled in.</p>
            : !seen ? <p class="sc-say">Reading the page…</p>
            : seen === "unread" ? <p class="sc-say">Mini couldn't read the page just now.</p>
            : seen.state === "say" ? <p class="sc-say">{seen.note === SAY.changed ? "None of its parts are on this page." : seen.note}</p>
            : seen.copies?.length ? seen.copies.map((c, i) => <PageCopyView key={i} copy={c} width={304} height={220} label={copyText(c.root)} />)
            : <WidgetBody data={seen.data as WgData} size="m" rows={5} />}
        </section>
        <dl class="sc-facts">
          <dt>Shows on</dt><dd>{pagesOf(card.match)}</dd>
          <dt>Reads</dt><dd>{card.parts.map((p, i) => p.label || `Part ${i + 1}`).join(", ")}</dd>
          {old && <><dt>Instead of</dt><dd>Your card {old.name}, which stays in your list</dd></>}
        </dl>
        <p class="sc-note"><Icon name="shield" size={13} /> It reads only these parts, only on this site, and only {(siteCards.value.awake ?? []).includes(card.match.host) ? `while you look at the card. You allowed ${card.match.host} to be opened in the background, and that holds for this card too` : "while you have the page open"}. What it reads stays on this device, and whoever made the card never sees it. It can't press anything or read what you type.</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
