// The Dashboard's Suggested shelf (AK10). A card names an app and a widget and gives a reason in at most 80 characters; it never shows
// an item of the app's data. "Add" / "Build one" and the card's More menu ("Not now", "Don't suggest…": this one, or from my usage / from the app) are messages to the shell, which owns the limits and
// the ledger. The shelf is a part of the page, never a modal. A `build` card with `steps` suggests a small app instead of a widget.
import { signal } from "@preact/signals";
import { useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover, useListMotion } from "@mini/kit";
import { dontSuggestChoices, type SuggestionCard, type SuggestionOp } from "@mini/types";
import { parseCards, shelfCards } from "../core/suggested";
import type { Bridge } from "../bridge";
import type { Store } from "../store";
import { audience } from "./Redacted";

export const cards = signal<SuggestionCard[]>([]);
let sendOp: (card: string, op: SuggestionOp) => void = () => {};

/** Listen for the shell's cards and tell it when the Dashboard is on screen. Call once with the bridge. */
export function wireSuggestions(bridge: Bridge): () => void {
  sendOp = (card, op) => bridge.send("suggestion.act", { card, op });
  const off = bridge.onSuggestions((v) => { cards.value = parseCards(v); });
  return off;
}
/** `visible` follows the Dashboard's own visibility: suggestions that need to read widget data wait until it is on screen. */
export function watchSuggestions(bridge: Bridge, visible: boolean): void { bridge.send("suggestions.watch", { visible }); }

export function Suggested({ store }: { store: Store }) {
  void audience.value;
  const list = shelfCards(cards.value, store.doc.value, audience.value);
  const grid = useRef<HTMLDivElement>(null);
  useListMotion(grid, list.map((c) => c.id));
  if (!list.length) return null;
  return (
    <section class="sg-shelf" aria-label="Suggested widgets" data-testid="suggested-shelf" data-mini-region="suggested" data-mini-region-label="Suggested widgets">
      <h2 class="sg-title">Suggested</h2>
      <div ref={grid} class="sg-grid">
        {list.map((c) => (
          <article key={c.id} data-flip-key={c.id} class="sg-card" aria-label={`Suggested: ${c.kind === "add" ? `${c.widgetTitle ?? c.widget} widget` : c.steps ? "a small app for this" : "a widget for this"}, ${c.appName}`} data-suggestion={c.id} data-source={c.source}>
            <div class="sg-head">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div class="sg-t">{c.kind === "add" ? `Add the ${c.widgetTitle ?? c.widget} widget?` : c.steps ? "Build a small app for this?" : "Build a widget for this?"}</div>
                <div class="sg-s">{c.steps ? c.steps.map((s) => s.actionTitle).join(" · ") : `${c.appName}${c.kind === "build" && c.actionTitle ? ` · ${c.actionTitle}` : ""}`}</div>
              </div>
              <span class="sg-from" title={c.source === "usage" ? "From how you use Mini. Only counts are kept, on this computer." : `Suggested by ${c.appName}`}><Icon name={c.source === "usage" ? "clock" : "layers"} size={12} /></span>
            </div>
            <p class="sg-why">{c.reason}</p>
            <div class="sg-actions">
              {c.kind === "add" ? <Button size="sm" kind="primary" onClick={() => sendOp(c.id, "add")}>Add</Button> : <Button size="sm" kind="primary" onClick={() => sendOp(c.id, "build")}>Build one</Button>}
              <CardMore card={c} onPick={(op) => sendOp(c.id, op)} />
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/** The name a card's More menu is labelled with: the widget for an add card, else what it would build from. */
const cardName = (c: SuggestionCard) => c.kind === "add" ? (c.widgetTitle ?? c.widget) : c.steps ? "a small app" : (c.actionTitle ?? c.appName);

/** One More per card: "Not now", then "Don't suggest…", which shows how far it goes in place (LIB-21: the same choices as the shell's shelf). */
function CardMore({ card, onPick }: { card: SuggestionCard; onPick: (op: SuggestionOp) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [never, setNever] = useState(false);
  const close = () => { setAt(null); setNever(false); };
  const pick = (op: SuggestionOp) => () => { close(); onPick(op); };
  const label = `More for ${cardName(card)}`;
  return (
    <>
      <IconButton icon="more" label={label} haspopup="menu" expanded={!!at} onClick={(e) => {
        if (at) return close();
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt({ x: r.left, y: r.bottom + 4 });
      }} />
      {at && (
        <Popover x={at.x} y={at.y} width={260} label={label} onClose={close}>
          <MenuItem onClick={pick("notNow")}>Not now</MenuItem>
          <MenuSep />
          {never
            ? dontSuggestChoices(card).map((o) => <MenuItem key={o.op} sub={o.sub} onClick={pick(o.op)}>{o.label}</MenuItem>)
            : <MenuItem onClick={() => setNever(true)}>Don't suggest…</MenuItem>}
        </Popover>
      )}
    </>
  );
}
