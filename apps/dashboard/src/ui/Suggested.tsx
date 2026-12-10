// The Dashboard's Suggested shelf (AK10). A card names an app and a widget and gives a reason in at most 80 characters; it never shows
// an item of the app's data. "Add" / "Build one" / "Not now" / "Don't suggest this" are messages to the shell, which owns the limits and
// the ledger. The shelf is a part of the page, never a modal. A `build` card with `steps` suggests a small app instead of a widget.
import { signal } from "@preact/signals";
import { Button, Icon } from "@mini/kit";
import type { SuggestionCard, SuggestionOp } from "@mini/types";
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
  if (!list.length) return null;
  return (
    <section class="sg-shelf" aria-label="Suggested widgets" data-testid="suggested-shelf" data-mini-region="suggested" data-mini-region-label="Suggested widgets">
      <h2 class="sg-title">Suggested</h2>
      <div class="sg-grid">
        {list.map((c) => (
          <article key={c.id} class="sg-card" aria-label={`Suggested: ${c.kind === "add" ? `${c.widgetTitle ?? c.widget} widget` : c.steps ? "a small app for this" : "a widget for this"}, ${c.appName}`} data-suggestion={c.id} data-source={c.source}>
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
              <Button size="sm" kind="ghost" onClick={() => sendOp(c.id, "notNow")}>Not now</Button>
              <Button size="sm" kind="ghost" onClick={() => sendOp(c.id, c.source === "usage" ? "neverUsage" : "neverApp")}>{c.source === "usage" ? "Don't suggest from my usage" : "Don't suggest this"}</Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
