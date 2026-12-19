// Rapid (Labs, Builder setting `labsRapid`, off by default). One sentence, several takes on the app side by side, each one
// running in Builder's own sandboxed preview. "Use this one" makes a take the working draft; "More like this" keeps it and
// replaces the others with its neighbours. Builder makes every take itself (core/rapid.ts), without a model, so they are there as
// soon as the sentence is. Nothing changes in the project until a take is used; after that the draft is refined as any draft is,
// with Draft with Agent on the Compose page.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { RAPID_COUNT, moreLike, variants, type Variant } from "../core/rapid";
import { EXAMPLES } from "../core/sentenceApp";
import type { Draft } from "../core/types";

export function Rapid({ draft, onApply, onUsed, onClose, preview, initial }: {
  draft: Draft;
  /** Open the take in Builder. Resolves false when the project changed under it. */
  onApply: (next: Draft, base: Draft) => Promise<boolean>;
  /** A take became the draft. */
  onUsed: (v: Variant) => void;
  onClose: () => void;
  /** Builder's live preview for a draft. */
  preview?: (d: Draft) => ComponentChildren;
  /** A sentence to start with in the box. It is shown, and no takes are made until the person asks. */
  initial?: string;
}) {
  const [text, setText] = useState(initial ?? "");
  const [made, setMade] = useState<{ sentence: string; seed: number; near: string | null; takes: Variant[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); }, []);

  const make = (words: string, seed = 0) => {
    const said = words.trim();
    if (!said) return;
    setFailed(false);
    setMade({ sentence: said, seed, near: null, takes: variants(said, draft, seed) });
  };
  const more = (v: Variant) => {
    if (!made) return;
    setFailed(false);
    setMade({ ...made, near: v.key, takes: moreLike(made.sentence, draft, v, made.seed) });
  };
  const use = async (v: Variant) => {
    if (busy) return;
    setBusy(true);
    const ok = await onApply(v.draft, draft);
    setBusy(false);
    if (ok) onUsed(v);
    else setFailed(true);
  };

  return (
    <section class="rp" aria-label="Rapid" onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) onClose(); }}>
      <div class="ph">
        <h2 class="cap-t">Rapid</h2>
        <span class="grow" />
        <button type="button" class="btn sm" onClick={onClose}>Use the form instead</button>
      </div>
      <form class="stack" onSubmit={(e) => { e.preventDefault(); make(text); }}>
        <label class="lbl" for="rp-in">Describe it in one sentence</label>
        <textarea id="rp-in" ref={box} class="inp sa-in" rows={2} maxLength={600} value={text} placeholder={EXAMPLES[0]?.text}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); make(text); } }} />
        <fieldset class="row-gap sa-ex">
          <legend class="sr">Examples</legend>
          {EXAMPLES.map((x) => (
            <button key={x.label} type="button" class="btn sm" aria-pressed={text === x.text} onClick={() => { setText(x.text); make(x.text); }}>{x.label}</button>
          ))}
        </fieldset>
        <div class="row-gap">
          <button type="submit" class="btn primary" disabled={!text.trim()}>{`Make ${RAPID_COUNT} takes`}</button>
          <button type="button" class="btn" disabled={!made} onClick={() => { if (made) make(made.sentence, made.seed + 1); }}>Show other takes</button>
        </div>
        <p class="muted small">Builder makes these itself from its blueprints and page layouts, without a model. Nothing changes in your project until you use one.</p>
      </form>

      <p class="sr" role="status" aria-live="polite">{made ? `${made.takes.length} takes on ${made.sentence}` : ""}</p>
      {failed && <p class="muted small" role="alert">The project changed while you were choosing, so nothing was replaced. Choose again.</p>}
      {made && (
        <ul class="rp-grid" aria-label="Takes">
          {made.takes.map((v, i) => (
            <li key={v.key} class="rp-take" data-take={v.key} data-near={made.near === v.key ? "true" : undefined}>
              <div class="rp-h">
                <span class="txt">
                  <b>{v.title}</b>
                  <span class="muted">{v.page}</span>
                </span>
                {i === 0 && made.near === null && <span class="muted small">Builder's first pick</span>}
                {made.near === v.key && <span class="muted small">More like this one</span>}
              </div>
              <div class="rp-stage">{preview ? preview(v.draft) : <p class="muted pad" role="status">Loading preview…</p>}</div>
              <div class="row-gap">
                <button type="button" class="btn primary sm" disabled={busy} onClick={() => void use(v)} aria-label={`Use this one: ${v.title}, ${v.page}`}>Use this one</button>
                <button type="button" class="btn sm" disabled={busy || made.near === v.key} onClick={() => more(v)} aria-label={`More like this: ${v.title}, ${v.page}`}>More like this</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
