// The live card Mini suggests, at the end of the sidebar (cardOffers.ts): the card as it would look, what Mini noticed, and Keep card,
// Change… or Not now. It takes no focus and covers nothing. After Not now one line offers to stop the suggestions altogether.
import { useEffect, useState } from "preact/hooks";
import { Button, Icon, WidgetBody, type WgData } from "@mini/kit";
import { OFFER_CHANGE, OFFER_KEEP, OFFER_NO, OFFER_OFF } from "../../state/cardOffer";
import { BROWSER_APP } from "../../state/labs";
import { sidebarWidth } from "../../state/store";
import { dropOffer, offered, watchLooks, type Offered } from "./cardOffers";
import { sidebarCommand, sidebarQuery } from "./commands";
import { entries } from "../../state/sidebar";
import { liveCardsShown } from "./liveCardsShown";
import { LiveCopies } from "./siteCard";
import "./cardOffer.css";

/** How long the line after an answer stays. */
export const AFTER_MS = 8_000;
/** What the offer keeps free beside the card's picture: its margin and the padding of both boxes, on each side. */
const ROOM = 44, HEIGHT = 170;
type After = "kept" | "no" | "off";
const SAID: Record<After, string> = {
  kept: "Card kept. Rest the pointer on its tab to see it.",
  no: "Mini won't suggest one for this page for three months.",
  off: "Mini won't suggest cards. You can turn it on again in the Live card dialog.",
};

export function CardOffer() {
  useEffect(() => watchLooks(), []);
  const [after, setAfter] = useState<{ said: After; id: string } | null>(null);
  useEffect(() => { if (!after) return; const t = setTimeout(() => setAfter(null), AFTER_MS); return () => clearTimeout(t); }, [after]);
  const o = offered.value;
  if (!liveCardsShown.value) return null;
  if (o) return <Offer key={o.id + o.since} o={o} onDone={(said) => { dropOffer(); setAfter(said && { said, id: o.id }); }} />;
  if (!after) return null;
  return (
    <div class="card-offer" data-after="">
      <p class="card-offer-why" role="status">{SAID[after.said]}</p>
      {after.said === "no" && <Button size="sm" kind="ghost" onClick={() => { void tell(after.id, OFFER_OFF).then((ok) => { if (ok) setAfter({ said: "off", id: after.id }); }); }}>Stop suggesting cards</Button>}
    </div>
  );
}

const tell = async (id: string, action: string): Promise<boolean> =>
  ((await sidebarQuery(BROWSER_APP, "action", { id, action }, 4_000).catch(() => null)) as { done?: unknown } | null)?.done === true;

function Offer({ o, onDone }: { o: Offered; onDone: (said: After | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answer = async (action: string, said: After | null) => {
    if (busy) return;
    setBusy(true); setError("");
    if (action === OFFER_CHANGE) {
      const e = entries.peek().find((x) => x.appId === BROWSER_APP && x.id === o.id);
      if (e) await sidebarCommand(e, "activate");
    }
    const ok = await tell(o.id, action);
    // A no is a no, also when it could not be written down.
    if (ok || action === OFFER_NO) onDone(said);
    else { setBusy(false); setError("That didn't work. Try again."); }
  };
  const { card } = o;
  return (
    <section class="card-offer" aria-label={`Suggested live card for ${o.host}`}>
      <p class="card-offer-ask"><Icon name="eye" size={13} /><span>Keep this card for {o.host}?</span></p>
      <div class="card-offer-card">
        <span class="sb-live-name">{card.name}</span>
        {card.copies ? <LiveCopies copies={card.copies} width={Math.max(140, sidebarWidth.value - ROOM)} height={HEIGHT} /> : <WidgetBody data={card.data as WgData} size="m" rows={4} />}
      </div>
      <p class="card-offer-why">{o.why} It would show when you rest on the tab.</p>
      <div class="card-offer-acts">
        <Button size="sm" kind="primary" disabled={busy} onClick={() => void answer(OFFER_KEEP, "kept")}>Keep card</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => void answer(OFFER_CHANGE, null)}>Change…</Button>
        <Button size="sm" kind="ghost" disabled={busy} onClick={() => void answer(OFFER_NO, "no")}>Not now</Button>
      </div>
      {error && <p class="card-offer-why" role="alert">{error}</p>}
    </section>
  );
}
