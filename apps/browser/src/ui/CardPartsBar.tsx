// Live cards for websites (Labs): the bar above a page while the person picks parts of it for a card (../cardParts.ts). It names what
// is picked, has a box for what the card should show, and makes the card. It stands above the page, never over it.
import { useEffect, useRef } from "preact/hooks";
import { Button, Icon, IconButton, Spinner, useKeepFocus } from "@mini/kit";
import { cardDraft } from "../siteCardEdit";
import { dropPicked, makeCard, partsPicking, stopParts, wantParts, widenPicked, type PartsPicking } from "../cardParts";
import { MAX_WANT } from "../core/cardAsk";
import type { PickRefusal } from "../core/partsPicker";
import { MAX_PARTS } from "../core/siteCards";
import { quietToast } from "../live";
import { siteCardsOn } from "../siteCards";
import "./CardPartsBar.css";

const REFUSED: Record<PickRefusal, string> = {
  typed: "A card can't show a box people type in. Pick something the page shows.",
  empty: "That part has nothing to show. Try a part around it.",
  full: `A card shows up to ${MAX_PARTS} parts. Click one again to let it go.`,
  frame: "That part belongs to another site shown inside this page.",
};

export function CardPartsBar({ front }: { front: string | undefined }) {
  const p = partsPicking.value, on = siteCardsOn.value;
  // It goes with its tab: another tab in front, or the switch turned off, ends the pick.
  const gone = !!p && (!on || p.tabId !== front);
  useEffect(() => { if (gone) stopParts(); }, [gone]);
  useEffect(() => stopParts, []);
  if (!p || gone || cardDraft.value) return null;
  return <Bar key={p.tabId} p={p} />;
}

function Bar({ p }: { p: PartsPicking }) {
  const box = useRef<HTMLInputElement>(null);
  // A part that is let go takes its button with it: the keyboard goes on beside it.
  const bar = useRef<HTMLElement>(null);
  useKeepFocus(bar);
  const no = p.refused;
  useEffect(() => { if (no) quietToast(REFUSED[no.why]); }, [no?.n]);
  // The first part is picked: the words come next. A pick that began in this box keeps its place.
  const some = p.parts.length > 0, words = !!p.want.trim();
  useEffect(() => { if (some) box.current?.focus(); }, [some]);
  const make = () => { if (some && !p.asking) void makeCard(); };
  return (
    <section ref={bar} class="cp-bar" aria-label="Parts for a live card" data-mini-region="card-parts" data-mini-region-label="Parts for a live card"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); stopParts(); } }}>
      <div class="cp-row">
        <Icon name="eye" size={14} />
        <strong class="cp-title">Live card</strong>
        {some ? <ol class="cp-parts" aria-label="Picked parts">
          {p.parts.map((x, i) => <li key={x.path}><span class="num">{i + 1}</span><span class="cp-says">{x.says || "Picture"}</span>
            {!p.asking && <IconButton icon="x" label={`Let go of ${x.says || `part ${i + 1}`}`} onClick={() => dropPicked(x.path)} />}</li>)}
        </ol> : <span class="cp-hint">Click the parts of the page you want on the card.</span>}
        {some && !p.asking && <Button size="sm" kind="ghost" title="Take the part around the last one" onClick={widenPicked}>Wider</Button>}
        <span class="cp-end"><IconButton icon="x" label={p.asking ? "Stop and close" : "Close without making a card"} onClick={stopParts} /></span>
      </div>
      <form class="cp-row" onSubmit={(e) => { e.preventDefault(); make(); }}>
        <input ref={box} class="cp-want" aria-label="What the card should show" placeholder="What should it show? For example: only the score and the time left" maxLength={MAX_WANT}
          value={p.want} disabled={p.asking} onInput={(e) => wantParts(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "ArrowUp" && some && !e.isComposing) { e.preventDefault(); widenPicked(); } }} />
        {p.asking ? <span class="cp-busy" role="status"><Spinner color="var(--muted)" label="" /> The agent is choosing…</span>
          : <Button size="sm" kind="primary" type="submit" icon={words ? "agent" : undefined} disabled={!some}>{words ? "Ask the agent" : "Make card"}</Button>}
      </form>
      {words && !p.asking && <p class="cp-note">Your words and what these parts say go to the Agent's model. It uses some of your usage, and the chat stays in the Agent.</p>}
    </section>
  );
}
