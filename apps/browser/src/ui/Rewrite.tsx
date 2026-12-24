// The web, rewritten for you (Labs, `labsRewrite`; frontier.html#rewritten-web). In Reader, the article rewritten for the
// person: shorter, plainer, or for a goal they type. Every sentence carries a mark that names the passage it came from, and
// hovering or focusing it lights that passage in the original beside it. "What I dropped" lists what the rewrite left out,
// each with Restore. Sentences Mini couldn't find in the page are set apart and never shown as part of the rewrite. "Show
// original" is one press away, and nothing is saved: the state is in memory (../rewrite.ts), the logic in ../core/rewrite.ts.
import { useSignal } from "@preact/signals";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Field, IconButton, Segmented, Spinner } from "@mini/kit";
import type { Article } from "../core/reader";
import { keptLine, withRestored, type DroppedPassage, type RewriteCondenser, type RewriteMode, type RewriteSentence, type SourceSentence } from "../core/rewrite";
import { askAgain, closeRewrite, modelMissing, rewriteFor, runRewrite, setAsk, showOriginal, toggleRestored } from "../rewrite";
import type { ReaderPrefs } from "./Reader";

const MODES: { value: RewriteMode; label: string }[] = [
  { value: "shorter", label: "Shorter" },
  { value: "plainer", label: "Plainer" },
  { value: "goal", label: "For a goal" },
];

const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const paras = (ids: readonly number[], sentences: readonly SourceSentence[]) => [...new Set(ids.map((i) => sentences[i].para))];
const paraLabel = (ps: number[]) => (ps.length === 1 ? `¶${ps[0]}` : `¶${ps[0]}–${ps[ps.length - 1]}`);

/** The rewrite of the Reader's article, for one tab. Never drawn for a private tab (Main never opens it there). */
export function RewriteView({ tabId, article, prefs, condenser, isPrivate }: {
  tabId: string;
  article: Article & { url: string };
  prefs: ReaderPrefs;
  condenser: RewriteCondenser | null;
  isPrivate: boolean;
}) {
  const st = rewriteFor(tabId, article);
  const srcEl = useRef<HTMLElement>(null);
  const headEl = useRef<HTMLHeadingElement>(null);
  const askForm = useRef<HTMLFormElement>(null);
  const changeFocus = useRef<{ from: HTMLButtonElement; tabId: string; article: Article }>();
  const goalFocus = useRef<{ from: HTMLButtonElement; tabId: string; article: Article }>();
  const dropsList = useRef<HTMLUListElement>(null);
  const previousView = useRef({ tabId, article, run: st?.run, status: st?.status, isPrivate });
  const composingGoal = useSignal(false);
  useLayoutEffect(() => { composingGoal.value = false; }, [tabId, article]);
  const rw = st?.rewrite;
  // Source IDs and rendered keys start over in each result. A new view must not inherit an old hover or focus.
  const sourceVisit = useMemo(() => Symbol(), [tabId, article, rw, st?.run, st?.status, st?.front, isPrivate]);
  const [sourceLit, setLit] = useState<{ visit: symbol; key: string; ids: number[] } | null>(null);
  const lit = sourceLit?.visit === sourceVisit ? sourceLit : null;
  const dropFocus = useRef<{ id: string; from: HTMLButtonElement; rewrite: typeof rw }>();
  const noText = !!rw && !rw.sentences.length;
  const emptyPlainer = rw?.engine === "local" && rw.ask.mode === "plainer" && !rw.paragraphs.length;
  const restored = useMemo(() => new Set(st?.restored ?? []), [st?.restored]);
  const items = useMemo(() => (rw ? withRestored(rw, restored) : []), [rw, restored]);
  const used = useMemo(() => new Set(items.flatMap((it) => (it.kind === "para" ? it.para.sentences.flatMap((s) => s.sources) : it.passage.sentences))), [items]);
  const litIds = useMemo(() => new Set(lit?.ids ?? []), [lit]);
  // Bring the lit passage into view inside the original's own scroller only, so the rewrite never jumps under the pointer.
  useEffect(() => {
    const box = srcEl.current;
    const first = lit && box?.querySelector<HTMLElement>(`[data-s="${lit.ids[0]}"]`);
    if (!box || !first) return;
    const top = first.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - first.offsetHeight) box.scrollTop = Math.max(0, top - box.clientHeight / 3);
  }, [lit]);
  // Recover focus lost when the form went away, but do not treat another tab's already-ready view as a completion.
  const status = st?.status;
  const runId = st?.run;
  useEffect(() => {
    const previous = previousView.current;
    previousView.current = { tabId, article, run: runId, status, isPrivate };
    if (previous.tabId === tabId && previous.article === article && previous.run === runId &&
        !previous.isPrivate && !isPrivate && previous.status === "working" && status === "ready" &&
        document.activeElement === document.body) headEl.current?.focus();
  }, [tabId, article, runId, status, isPrivate]);
  const askMode = st?.ask.mode;
  useLayoutEffect(() => {
    const focus = changeFocus.current, goal = goalFocus.current;
    changeFocus.current = undefined; goalFocus.current = undefined;
    const active = document.activeElement;
    if (isPrivate || status !== "asking") return;
    const field = askForm.current?.querySelector<HTMLInputElement>('input[type="text"]');
    // The embedded Browser cannot use HTML autofocus. Only the user's freshly selected goal control may move focus to
    // its field. Arrow-key roving starts at the previously selected tab and keeps the tab strip's own focus behavior.
    if (goal && goal.tabId === tabId && goal.article === article && askMode === "goal" &&
        goal.from.isConnected && active === goal.from) {
      field?.focus({ preventScroll: true });
      return;
    }
    if (!focus || focus.tabId !== tabId || focus.article !== article ||
        focus.from.isConnected || (active !== document.body && active !== focus.from)) return;
    // A focused Change button disappeared. Restore focus to its own goal field or selected mode, not a newer control.
    const next = askMode === "goal" ? field : askForm.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    next?.focus({ preventScroll: true });
  }, [tabId, article, status, askMode, isPrivate]);
  useLayoutEffect(() => {
    const focus = dropFocus.current;
    dropFocus.current = undefined;
    const active = document.activeElement;
    if (!focus || focus.rewrite !== rw || restored.has(focus.id) ||
        (active !== focus.from && active !== document.body)) return;
    // The inline button is gone. Continue at the same passage, now offered as Restore.
    [...(dropsList.current?.querySelectorAll<HTMLLIElement>("[data-rewrite-drop]") ?? [])]
      .find(row => row.dataset.rewriteDrop === focus.id)?.querySelector("button")?.focus();
  }, [restored, rw]);
  if (!st || isPrivate) return null;

  const missing = modelMissing.value;
  const onDevice = !!st.ask.local || !!missing || !condenser || st.ask.mode === "plainer";
  const canRun = st.ask.mode !== "goal" || (!composingGoal.value && !!st.ask.goal?.trim());
  const updateGoal = (goal: string) => {
    const current = rewriteFor(tabId, article);
    if (current?.status === "asking" && current.ask.mode === "goal") setAsk(tabId, { ...current.ask, goal });
  };
  const run = () => {
    const current = rewriteFor(tabId, article);
    if (current?.status !== "asking" || (current.ask.mode === "goal" && (composingGoal.peek() || !current.ask.goal?.trim()))) return;
    void runRewrite(tabId, article.blocks, condenser, isPrivate);
  };
  const light = (key: string, ids: number[]) => setLit({ visit: sourceVisit, key, ids });
  const unlight = (key?: string) => setLit((l) => (l?.visit === sourceVisit && (key === undefined || l.key === key) ? null : l));
  // Hovering a sentence lights its source: the article listens once and finds the sentence by its data attributes. The keyboard
  // way is each sentence's mark, which lights the same passage on focus.
  const hover = (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>("[data-k]");
    if (!el) return;
    const key = el.dataset.k ?? "";
    if (lit?.key !== key) light(key, (el.dataset.src ?? "").split(" ").filter(Boolean).map(Number));
  };

  const sources = rw?.sentences ?? [];
  const sentence = (s: RewriteSentence, key: string) => {
    const ps = paras(s.sources, sources);
    const from = s.sources.map((i) => sources[i].text).join(" ");
    return (
      <span key={key} class={`rw-s${lit?.key === key ? " lit" : ""}`} data-k={key} data-src={s.sources.join(" ")}>
        {s.text}
        <button type="button" class="rw-mark" aria-label={`From the original, ${ps.length === 1 ? "paragraph" : "paragraphs"} ${ps.join(" and ")}: ${clip(from, 200)}`}
          onFocus={() => light(key, s.sources)} onBlur={() => unlight(key)} onClick={() => light(key, s.sources)}>{paraLabel(ps)}</button>{" "}
      </span>
    );
  };
  const restoredBlock = (d: DroppedPassage) => (
    <div key={d.id} class="rw-restored">
      <span class="rw-tag">Restored from the original</span>
      <p class="rw-restored-p">{sentence({ text: d.text, sources: d.sentences }, d.id)}</p>
      <button type="button" class="zoom-link" aria-label={`Drop again: ${clip(d.text, 80)}`} onClick={(e) => {
        if (e.currentTarget === document.activeElement) dropFocus.current = { id: d.id, from: e.currentTarget, rewrite: rw };
        toggleRestored(tabId, d.id);
      }}>Drop again</button>
    </div>
  );

  return (
    <section class={`reader rw ${prefs.theme} ${prefs.font}`} aria-label="Rewritten for you">
      <div class="rw-bar">
        <h2 class="rw-h">Rewritten for you</h2>
        <span class="rw-by">{st.status === "ready" && rw ? (rw.engine === "model" ? "By your model" : "On this device") : ""}</span>
        <span class="rw-grow" />
        <Button size="sm" onClick={() => showOriginal(tabId)}>Show original</Button>
        <IconButton icon="x" size={14} label="Close the rewrite" onClick={() => closeRewrite(tabId)} />
      </div>

      {st.status === "asking" && (
        <form ref={askForm} class="rw-ask" onSubmit={(e) => { e.preventDefault(); run(); }}>
          {st.preparationFailed && <p class="rw-note" role="alert">Couldn’t finish this rewrite. Your settings are still here. Try again.</p>}
          <Segmented label="Rewrite it" value={st.ask.mode} items={MODES} onChange={(mode) => {
            if (mode !== "goal") composingGoal.value = false;
            else if (st.ask.mode !== "goal") {
              const from = document.activeElement;
              if (from instanceof HTMLButtonElement && from.matches('[role="tab"][aria-selected="false"]') &&
                  askForm.current?.contains(from) && from.textContent?.trim() === MODES.find(m => m.value === mode)?.label) {
                goalFocus.current = { from, tabId, article };
              }
            }
            setAsk(tabId, { ...st.ask, mode });
          }} />
          {st.ask.mode === "goal" && (
            <Field key={tabId} label="Your goal" value={st.ask.goal ?? ""} placeholder="What do you want from this page?"
              onInput={(goal) => { if (!composingGoal.peek()) updateGoal(goal); }} onCompositionStart={() => { composingGoal.value = true; }}
              onCompositionEnd={(goal) => { updateGoal(goal); composingGoal.value = false; }} />
          )}
          {condenser && !missing && st.ask.mode !== "plainer" && (
            <Checkbox label="Only on this device" sub="Keep the page's own sentences, chosen here; nothing goes to your model."
              checked={!!st.ask.local} onChange={(local) => setAsk(tabId, { ...st.ask, local })} />
          )}
          <p class="rw-how">
            {st.ask.mode === "plainer"
              ? "Plainer keeps the page's plainest sentences as they are, on this device: your model can shorten a page but not reword it."
              : missing
                ? `Your model didn't answer last time (${missing}), so Mini offers only rewrites made on this device, from the page's own sentences.`
                : !condenser
                  ? "No model is set up, so Mini offers only rewrites made on this device, from the page's own sentences."
                  : onDevice
                    ? "Mini keeps the page's own sentences, chosen on this device."
                    : st.ask.mode === "goal"
                      ? "The article goes to your model to shorten, the way Pinch to shorten sends it, and the passages that match your goal are kept word for word. Your goal stays here."
                      : "The article goes to your model to shorten, the way Pinch to shorten sends it."}
            {" "}Nothing is saved, and the page doesn't change.
          </p>
          <div class="rw-row">
            <Button type="submit" kind="primary" size="sm" disabled={!canRun}>Rewrite</Button>
            {missing && <button type="button" class="zoom-link" onClick={() => { modelMissing.value = null; }}>Try my model again</button>}
          </div>
        </form>
      )}

      {st.status === "working" && <div class="rw-wait" role="status"><Spinner color="var(--muted)" /> {onDevice ? "Choosing sentences…" : "Your model is rewriting it…"}</div>}

      {/* Mounted before it has anything to say, so a screen reader announces what the rewrite turned out to be. */}
      <div class="rw-status" role="status">
        {st.status === "ready" && rw && (
          <>
            {rw.note && <p class="rw-note">{rw.note}</p>}
            {noText
              ? <p class="rw-empty">This page has no text to rewrite. The original is unchanged.</p>
              : rw.nothing
                ? <p class="rw-empty">Nothing on the page mentions those words. The original is unchanged; try other words.</p>
                : emptyPlainer
                  ? <p class="rw-empty">Plainer didn’t find any sentences to keep. The original is unchanged.</p>
                  : !rw.paragraphs.length && <p class="rw-empty">None of the rewrite could be found in the page, so none of it is shown. The original is one press away.</p>}
          </>
        )}
      </div>

      {st.status === "ready" && rw && (
        <>
          <div class="rw-cols">
            <article class="rw-out" style={{ fontSize: prefs.size }} aria-label={`${article.title}, rewritten`} onMouseMove={hover} onMouseLeave={() => unlight()}>
              <h1 class="rt" ref={headEl} tabIndex={-1}>{article.title}</h1>
              <div class="rm">
                <span>{MODES.find((m) => m.value === rw.ask.mode)?.label}{rw.ask.mode === "goal" && rw.ask.goal ? `: ${clip(rw.ask.goal, 60)}` : ""}</span>
                {!noText && <button type="button" class="zoom-link" onClick={(e) => {
                  if (e.currentTarget === document.activeElement) changeFocus.current = { from: e.currentTarget, tabId, article };
                  askAgain(tabId);
                }}>Change</button>}
              </div>
              {items.map((it) => it.kind === "restored"
                ? restoredBlock(it.passage)
                : it.para.heading
                  ? <h3 key={`p${it.key}`}>{it.para.sentences.map((s, k) => sentence(s, `p${it.key}.${k}`))}</h3>
                  : <p key={`p${it.key}`}>{it.para.sentences.map((s, k) => sentence(s, `p${it.key}.${k}`))}</p>)}
              {rw.unchecked.length > 0 && (
                <details key={`unchecked:${tabId}:${st.run}`} class="rw-unchecked">
                  <summary class="rw-unchecked-sum">{rw.unchecked.length === 1 ? "1 sentence Mini couldn't find in the page" : `${rw.unchecked.length} sentences Mini couldn't find in the page`}</summary>
                  <p>Your model wrote {rw.unchecked.length === 1 ? "this" : "these"}, but Mini couldn't match {rw.unchecked.length === 1 ? "it" : "them"} to the page, so {rw.unchecked.length === 1 ? "it isn't" : "they aren't"} part of the rewrite. Don't take {rw.unchecked.length === 1 ? "it" : "them"} as what the page says.</p>
                  <ul class="rw-unchecked-list">{rw.unchecked.map((u, k) => <li key={k}><s class="rw-unchecked-s">{u.text}</s> <span class="rw-why">{u.why}</span></li>)}</ul>
                </details>
              )}
            </article>
            <aside ref={srcEl} class="rw-src" aria-label="The original">
              <div class="rw-cap">The original</div>
              {article.blocks.map((b, bi) => {
                const ss = rw.sentences.filter((s) => s.block === bi);
                if (!ss.length) return null;
                const Tag = b.t === "h" ? "h4" : "p";
                return (
                  <Tag key={bi} class="rw-src-b">
                    <span class="rw-n" aria-hidden="true">¶{ss[0].para}</span>
                    {ss.map((s) => <span key={s.id} data-s={s.id} class={[litIds.has(s.id) ? "lit" : "", used.has(s.id) || s.kind === "h" ? "" : "gone"].filter(Boolean).join(" ") || undefined}>{s.text}{" "}</span>)}
                  </Tag>
                );
              })}
            </aside>
          </div>
          {!noText && <section class="rw-drops" aria-labelledby={`rw-drops-${tabId}`}>
            <h3 class="rw-drops-h" id={`rw-drops-${tabId}`}>What I dropped</h3>
            <p class="rw-stat" aria-live="polite">Kept {keptLine(rw, restored)}</p>
            {rw.dropped.length ? (
              <ul ref={dropsList} class="rw-drops-list">
                {rw.dropped.map((d) => {
                  const back = restored.has(d.id);
                  return (
                    <li key={d.id} data-rewrite-drop={d.id} class={back ? "rw-drop back" : "rw-drop"} onMouseEnter={() => light(d.id, d.sentences)} onMouseLeave={() => unlight(d.id)}>
                      <span class="rw-drop-t">“{clip(d.text)}”<small class="rw-drop-sub">{d.why} · ¶{d.para} · {d.words} {d.words === 1 ? "word" : "words"}</small></span>
                      <Button size="sm" onClick={() => toggleRestored(tabId, d.id)} label={`${back ? "Drop again" : "Restore"}: ${clip(d.text, 80)}`}>
                        {back ? "Drop again" : "Restore"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : <p class="rw-empty">{rw.nothing || emptyPlainer ? "Nothing was rewritten." : "Nothing. Every passage of the page is in the rewrite."}</p>}
          </section>}
        </>
      )}
    </section>
  );
}
