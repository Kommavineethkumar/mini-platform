// Intent tiling (labs.intenttile; state/intentTileStore.ts): the field at the top of the band's Arrange menu. Type what
// you are about to do and the preview shows the arrangement it reads (a glyph), the because line, and alternatives;
// nothing moves until you press Arrange, and one undo puts it back. With an empty field, the arrangement on screen says
// why it looks like this while it is still the one your words made.
import type { ComponentType } from "preact";
import { useState } from "preact/hooks";
import type { Mode } from "../state/layout";
import { TILE_FIELD_ID, type PanesPlan, type TilePlan } from "../state/intentTile";
import { arrangeIntent, canUndoIntent, previewIntent, tileWhy, undoIntent } from "../state/intentTileStore";
import { labIntentTile } from "../state/labs";
import "./intentTile.css";

type Glyph = ComponentType<{ mode: Mode; weights: readonly number[]; dock?: boolean; span?: "first" | "all"; w?: number; h?: number }>;

/** Examples that fill the field (they read against whatever is open). */
export const TILE_EXAMPLES = ["compare these two", "write while reading", "debug with agent below", "just this"] as const;

const shape = (p: PanesPlan) => ({ mode: Math.max(1, Math.min(3, p.cols.length)) as Mode, weights: p.weights, dock: !!p.dock, span: p.cols.length > 1 ? "all" as const : "first" as const });

function Why({ lines, id }: { lines: readonly string[]; id: string }) {
  return (
    <details class="it-why">
      <summary>Why, line by line</summary>
      <ul id={id}>{lines.map((l, k) => <li key={k}>{l}</li>)}</ul>
    </details>
  );
}

/** The field, the preview and its answers. `onDone` closes the menu after Arrange or Undo. */
export function IntentTileField({ glyph: G, onDone }: { glyph: Glyph; onDone: () => void }) {
  const [text, setText] = useState("");
  const [alt, setAlt] = useState<number | null>(null);
  if (!labIntentTile.value) return null;
  const preview = text.trim() ? previewIntent(text) : null;
  const ok = preview?.result.ok ? preview.result : null;
  const alts = preview?.alts ?? [];
  const plan: TilePlan | null = ok ? (alt !== null && alts[alt] ? alts[alt]!.plan : ok.plan) : null;
  const same = !!preview?.same && alt === null;
  const why = !text.trim() ? tileWhy.value : null;
  const arrange = () => { if (plan && !same && arrangeIntent(plan)) { setText(""); setAlt(null); onDone(); } };

  return (
    <section class="it" aria-labelledby="it-h">
      <div class="lp-h" id="it-h">Describe what you're about to do</div>
      <form class="it-bar" role="search" aria-label="Arrange for what you're doing" onSubmit={(e) => { e.preventDefault(); arrange(); }}>
        <input id={TILE_FIELD_ID} class="lp-input" type="text" value={text} maxLength={160} autoComplete="off" spellcheck={false}
          placeholder="write the reply while reading the thread" aria-describedby="it-because"
          onInput={(e) => { setText((e.currentTarget as HTMLInputElement).value); setAlt(null); }}
          onKeyDown={(e) => { if (e.key === "Escape" && text) { e.stopPropagation(); setText(""); setAlt(null); } }} />
        <button type="submit" class="lp-savebtn" disabled={!plan || same}>Arrange</button>
      </form>

      {!text.trim() && !why && (
        <div class="lp-quick it-ex" role="group" aria-label="Examples">
          {TILE_EXAMPLES.map((x) => <button key={x} type="button" class="lp-chip" onClick={() => { setText(x); setAlt(null); setTimeout(() => document.getElementById(TILE_FIELD_ID)?.focus(), 0); }}>{x}</button>)}
        </div>
      )}

      {preview && !ok && <p class="it-miss" id="it-because" role="status">{!preview.result.ok ? preview.result.reason : ""}</p>}

      {plan && (
        <div class="it-plan" role="status" aria-live="polite">
          <div class="it-row">
            {plan.kind === "panes" ? <span class="it-glyph"><G {...shape(plan)} w={34} h={24} /></span> : <span class="it-glyph it-room" aria-hidden="true">{plan.name.slice(0, 1).toUpperCase()}</span>}
            <p class="it-because" id="it-because">{same ? `The panes already look like this. ${plan.because}` : plan.because}</p>
          </div>
          {alts.length > 0 && (
            <div class="lp-quick" role="group" aria-label="Other arrangements">
              {alt !== null && <button type="button" class="lp-chip" onClick={() => setAlt(null)}>As I said it</button>}
              {alts.map((a, k) => (
                <button key={a.label} type="button" class={`lp-chip${alt === k ? " on" : ""}`} aria-pressed={alt === k} onClick={() => setAlt(alt === k ? null : k)}>
                  <G {...shape(a.plan)} w={18} h={12} />{a.label}
                </button>
              ))}
            </div>
          )}
          <Why lines={plan.lines} id="it-lines" />
        </div>
      )}

      {why && (
        <div class="it-plan it-done">
          <div class="lp-h">Why it looks like this</div>
          <p class="it-because">{why.because}</p>
          <Why lines={why.lines} id="it-done-lines" />
          {canUndoIntent.value && <div class="lp-quick"><button type="button" class="lp-chip" onClick={() => { if (undoIntent()) onDone(); }}>Undo arrangement</button></div>}
        </div>
      )}
      <p class="it-note">Read on this device by a few word rules: no model, nothing sent, nothing closed or run.</p>
    </section>
  );
}
