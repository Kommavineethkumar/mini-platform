// First look (Labs, Builder's own `labsFirstLook` setting, off by default): write the short note members see the first time they
// open this version of the app, and see it exactly as they will: a blue card with its badge, title, text, step count and "Got it".
// Plain text only; the shell draws it as text (ui/shell/src/frame/FirstLook.tsx). The rules: core/intro.ts.
import { useEffect, useMemo, useState } from "preact/hooks";
import { draftToManifest } from "../core/generate";
import { INTRO_LIMITS, addNote, chars, clearIntro, introOf, introProblems, patchNote, removeNote, setBadge, startIntro } from "../core/intro";
import type { Draft } from "../core/types";

export const FIRST_LOOK_HINT = "Shown once to each person the first time they open this version.";

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");
// DOM maxLength counts UTF-16 units; validation counts Unicode scalars. Leave room for valid supplementary characters.
// Keep the actual text editable if it exceeds the scalar limit; the existing problems list explains the limit.

/** The note editor. `set` gets the whole draft back with its `intro` changed. */
export function FirstLookEditor({ draft, set }: { draft: Draft; set: (d: Draft) => void }) {
  const views = useMemo(() => {
    const m = draftToManifest(draft) as { views?: { id?: unknown; title?: unknown }[] };
    return (Array.isArray(m.views) ? m.views : []).map((v) => ({ id: String(v.id), title: typeof v.title === "string" && v.title ? v.title : String(v.id) }));
  }, [draft]);
  const problems = useMemo(() => introProblems(draft, views.map((v) => v.id)), [draft, views]);
  const intro = draft.intro;
  const notes = intro?.notes ?? [];

  return (
    <section class="flk-edit stack" aria-label="First look">
      <div class="row-gap"><h3 class="cap-t">First look</h3><span class="flk-lab small muted">Labs</span></div>
      <p class="muted small">{FIRST_LOOK_HINT} Use it to introduce the app or what changed. Plain text only: no links or formatting.</p>
      {!intro ? (
        <div class="row-gap"><button type="button" class="btn" onClick={() => set(startIntro(draft))}>Add a First look note</button></div>
      ) : (
        <div class="flk-cols">
          <div class="stack">
            <div>
              <label class="lbl" for="flk-badge">Badge</label>
              <input id="flk-badge" class="inp" value={intro.badge ?? ""} maxLength={2 * INTRO_LIMITS.badge} placeholder="New" aria-describedby="flk-badge-h"
                onInput={(e) => set(setBadge(draft, oneLine((e.target as HTMLInputElement).value)))} />
              <div id="flk-badge-h" class="hint muted small">A word or two in the corner, like New. Leave it empty for none.</div>
            </div>
            {notes.map((n, i) => (
              <fieldset key={i} class="flk-note stack" data-note={i}>
                <legend class="lbl">{notes.length > 1 ? `Note ${i + 1} of ${notes.length}` : "Note"}</legend>
                <div>
                  <label class="lbl" for={`flk-title-${i}`}>Title</label>
                  <input id={`flk-title-${i}`} class="inp" value={n.title} maxLength={2 * INTRO_LIMITS.title}
                    onInput={(e) => set(patchNote(draft, i, { title: oneLine((e.target as HTMLInputElement).value) }))} />
                  <div class="hint muted small num">{chars(n.title)} of {INTRO_LIMITS.title}</div>
                </div>
                <div>
                  <label class="lbl" for={`flk-body-${i}`}>Text</label>
                  <textarea id={`flk-body-${i}`} class="inp flk-area" rows={3} value={n.body} maxLength={2 * INTRO_LIMITS.body}
                    onInput={(e) => set(patchNote(draft, i, { body: oneLine((e.target as HTMLTextAreaElement).value) }))} />
                  <div class="hint muted small num">{chars(n.body)} of {INTRO_LIMITS.body}</div>
                </div>
                {views.length > 1 && (
                  <div>
                    <label class="lbl" for={`flk-view-${i}`}>Show it on</label>
                    <select id={`flk-view-${i}`} class="inp" value={n.view ?? ""} onChange={(e) => set(patchNote(draft, i, { view: (e.target as HTMLSelectElement).value || undefined }))}>
                      <option value="">Any view</option>
                      {views.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
                    </select>
                  </div>
                )}
                <div class="row-gap">
                  <button type="button" class="btn sm" aria-label={`Remove note ${i + 1}`} onClick={() => set(removeNote(draft, i))}>Remove note</button>
                </div>
              </fieldset>
            ))}
            <div class="row-gap">
              <button type="button" class="btn sm" disabled={notes.length >= INTRO_LIMITS.notes} onClick={() => set(addNote(draft))}>Add another note</button>
              <span class="grow" />
              <button type="button" class="btn sm" onClick={() => set(clearIntro(draft))}>Remove First look</button>
            </div>
            {notes.length >= INTRO_LIMITS.notes && <p class="muted small">Up to {INTRO_LIMITS.notes} notes. People step through them with Next.</p>}
            {problems.length > 0 && (
              <ul class="flk-problems" aria-label="First look problems">
                {problems.map((p) => <li key={`${p.path}|${p.code}`} class="danger small">{p.message}</li>)}
              </ul>
            )}
          </div>
          <FirstLookPreview draft={draft} />
        </div>
      )}
    </section>
  );
}

/** What a member sees over the app's pane, step by step. Only complete notes show, as in the manifest. */
export function FirstLookPreview({ draft }: { draft: Pick<Draft, "intro" | "name"> }) {
  const intro = introOf(draft);
  const steps = (intro?.notes ?? []).filter((n) => n.title && n.body); // a half-written note is the editor's problem, not a step
  const [at, setAt] = useState(0);
  useEffect(() => { if (at >= steps.length) setAt(0); }, [steps.length, at]);
  const i = Math.min(at, Math.max(steps.length - 1, 0));
  const step = steps[i];
  const last = i >= steps.length - 1;
  return (
    <div class="flk-stage" aria-label="Preview: what people see the first time they open it">
      <div class="flk-pane" aria-hidden="true"><span class="flk-pane-name ell">{draft.name.trim() || "Your app"}</span></div>
      {step ? (
        <div class="flk-card" role="group" aria-label="First look preview" data-step={i}>
          <span class="flk-arrow" aria-hidden="true" />
          <div class="flk-top">
            <b class="flk-title">{step.title}</b>
            {intro?.badge && <span class="flk-badge">{intro.badge}</span>}
          </div>
          <p class="flk-body">{step.body}</p>
          <div class="flk-foot">
            {steps.length > 1 && <span class="flk-count num">{i + 1} of {steps.length}</span>}
            <span class="grow" />
            <button type="button" class="flk-btn" onClick={() => setAt(last ? 0 : i + 1)}>{last ? "Got it" : "Next"}</button>
          </div>
        </div>
      ) : (
        <p class="muted small flk-empty">Write a title and a line of text to see the note.</p>
      )}
    </div>
  );
}
