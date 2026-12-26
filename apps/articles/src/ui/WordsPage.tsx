// "Your words": the one place where a person sees and changes what comes first and what is left out, with what each word caught. The same
// page for one site, opened from there, holds the words for that site alone. Beside it, the posts that were left out.
import { Button, Field, IconButton, listStep, useListMotion } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Post, WordKind, WordSeen } from "../core/types";
import { needleOf, wordProblem } from "../core/wordMatch";
import { keyOf, type Reading } from "./params";
import { PostRow } from "./PostRow";
import { Rows } from "./Rows";
import type { State, Store } from "./store";
import { caughtWords, leftByDay, leftLine } from "./wordWords";

export type WordsPlace = { at: "words"; siteId?: string } | { at: "left" };

function Head({ store, title, sub }: { store: Store; title: string; sub: string }) {
  const h = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { h.current?.focus({ preventScroll: true }); }, []);
  return (
    <>
      <div class="brief-bar"><Button kind="ghost" size="sm" icon="left" onClick={() => store.go(null)}>Back</Button></div>
      <header class="words-head"><h2 ref={h} tabIndex={-1} class="brief-title" dir="auto">{title}</h2><p>{sub}</p></header>
    </>
  );
}

/** A list of words is one stop for Tab: the button the keyboard was on last, else the first. The arrow keys go from word to word. */
function useWordStops() {
  const list = useRef<HTMLUListElement>(null), last = useRef<Element | null>(null);
  const buttons = () => [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
  const set = () => { const all = buttons(), stop = all.find((b) => b === last.current) ?? all[0]; for (const b of all) b.tabIndex = b === stop ? 0 : -1; };
  useLayoutEffect(set);
  return {
    ref: list,
    onFocusIn: (e: FocusEvent) => { last.current = e.target as Element; set(); },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const all = buttons(), to = listStep(e.key, all.indexOf(e.target as HTMLElement), all.length);
      if (to === null) return;
      e.preventDefault();
      all[to]?.focus();
    },
  };
}

interface SectionProps { store: Store; kind: WordKind; words: WordSeen[]; title: string; sub: string; label: string; button: string; siteId?: string; note?: string | null; children?: preact.ComponentChildren }
function Section({ store, kind, words, title, sub, label, button, siteId, note, children }: SectionProps) {
  const [text, setText] = useState(""), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null), stops = useWordStops();
  useListMotion(box, words.map((w) => w.id));
  const add = async () => {
    if (busy || !text.trim()) return;
    const from = document.activeElement;
    const why = wordProblem(text.trim());
    setProblem(why);
    if (why) return;
    setBusy(true);
    const done = await store.addWord({ kind, text: text.trim(), ...(siteId ? { siteId } : {}) });
    setBusy(false);
    if (!done) return;
    setText("");
    // The button turns off with the empty field: a keyboard that is still on it goes on with the next word.
    if (from instanceof HTMLButtonElement && (document.activeElement === from || document.activeElement === document.body)) box.current?.querySelector<HTMLElement>("input")?.focus();
  };
  const remove = (w: WordSeen, at: number) => {
    void store.removeWord(w);
    // The button goes with its word: the keyboard goes on with the next one, or with the field.
    requestAnimationFrame(() => { const all = box.current?.querySelectorAll<HTMLElement>(".word button"); (all?.[Math.min(at, all.length - 1)] ?? box.current?.querySelector<HTMLElement>("input"))?.focus(); });
  };
  const watched = new Set(kind === "left" ? store.state.words.filter((w) => w.kind === "watched").map((w) => needleOf(w.text).key) : []);
  return (
    <section class="words-part" ref={box} aria-labelledby={`words-${kind}`}>
      <h3 id={`words-${kind}`}>{title}</h3>
      <p class="muted">{sub}</p>
      <div class="words-add">
        <Field ariaLabel={label} placeholder={label} value={text} error={problem ?? undefined} onInput={(v) => { setText(v); setProblem(null); }} onEnter={() => void add()} />
        <Button disabled={!text.trim()} busy={busy} onClick={() => void add()}>{button}</Button>
      </div>
      {words.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari
        <ul role="list" class="words-list" {...stops}>
          {words.map((w, i) => (
            <li key={w.id} data-flip-key={w.id} class="word">
              <div>
                <span class="word-text" dir="auto">{w.text}</span>
                <span class="row-facts">{!siteId && w.siteId && <span dir="auto">{`Only from ${store.state.sites.find((s) => s.id === w.siteId)?.title}`}</span>}<span>{caughtWords(w.caught)}</span></span>
                {watched.has(needleOf(w.text).key) && <span class="word-note">You also watch for this, so its posts still come.</span>}
              </div>
              <IconButton icon="x" label={`Remove ${w.text}`} title="Remove" size={14} onClick={() => remove(w, i)} />
            </li>
          ))}
        </ul>
      )}
      {note && <p class="muted">{note}</p>}
      {children}
    </section>
  );
}

export function WordsPage({ store, state, siteId }: { store: Store; state: State; siteId?: string }) {
  const site = siteId ? state.sites.find((s) => s.id === siteId) : undefined, here = new Set(state.sites.map((s) => s.id));
  const of = (kind: WordKind) => state.words.filter((w) => w.kind === kind && (site ? w.siteId === site.id : w.siteId === undefined || here.has(w.siteId)));
  const watched = state.words.filter((w) => w.kind === "watched"), left = of("left");
  const wins = watched.length > 0 && (left.length > 0 || of("only").length > 0) ? "A post with a word you watch for always comes, whatever you leave out." : null;
  const everywhere = site ? state.words.filter((w) => w.kind === "left" && !w.siteId) : [];
  const seeLeft = state.left.length > 0 && <Button kind="ghost" size="sm" class="words-link" onClick={() => store.go({ at: "left" })}>See the posts left out</Button>;
  if (site) return (
    <div class="words mini-settle-sm" key={site.id}>
      <Head store={store} title={site.title} sub="Choose by words which posts of this site come under New. The rest wait under the site." />
      <Section store={store} kind="only" siteId={site.id} words={of("only")} title="Only these" sub="When there is a word here, only posts that mention one of them come." label="A word you follow this site for" button="Add" />
      <Section store={store} kind="left" siteId={site.id} words={left} title="Left out" sub="Posts from this site that mention one of these do not come." label="A word to leave out" button="Leave out" note={wins}>
        {seeLeft}
      </Section>
      <p class="words-more muted">{everywhere.length ? `${everywhere.length === 1 ? "One more word is" : `${everywhere.length} more words are`} left out for all sites. ` : "To watch for a word, or leave one out for all sites, go to your words. "}<Button kind="ghost" size="sm" class="words-link" onClick={() => store.go({ at: "words" })}>Your words for all sites</Button></p>
    </div>
  );
  const only = of("only"), sites = state.sites.filter((s) => only.some((w) => w.siteId === s.id));
  return (
    <div class="words mini-settle-sm" key="all">
      <Head store={store} title="Your words" sub="Choose what comes first under New, and what does not come. Nothing is deleted." />
      <Section store={store} kind="watched" words={watched} title="Watched" sub="Posts that mention one of these come first, from any site you follow." label="A word to watch for" button="Watch for it" />
      <Section store={store} kind="left" words={left} title="Left out" sub="Posts that mention one of these wait under their site." label="A word to leave out" button="Leave out" note={wins}>
        {seeLeft}
      </Section>
      {sites.length > 0 && (
        <section class="words-part" aria-labelledby="words-only">
          <h3 id="words-only">Sites followed for a few words</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
          <ul role="list" class="words-list">
            {sites.map((s) => (
              <li key={s.id} class="word">
                <div><span class="word-text" dir="auto">{s.title}</span><span class="row-facts"><span dir="auto">{`Only ${only.filter((w) => w.siteId === s.id).map((w) => w.text).join(", ")}`}</span></span></div>
                <Button kind="ghost" size="sm" title={`Change the words for ${s.title}`} onClick={() => store.go({ at: "words", siteId: s.id })}>Change</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p class="words-more muted">To choose words for one site, open it under Sites and press Site options.</p>
    </div>
  );
}

export function LeftPage({ store, state, reading, onOpen }: { store: Store; state: State; reading: Reading | null; onOpen: (p: Post) => void }) {
  const { today, before } = leftByDay(state.left), now = reading && keyOf(reading);
  const part = (id: string, title: string, posts: Post[]) => posts.length > 0 && (
    <section class="group" aria-labelledby={id}>
      <h3 class="left-day" id={id}>{title}</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
      <ul role="list">{posts.map((p) => <PostRow key={p.id} post={p} site={state.sites.find((s) => s.id === p.siteId)?.title} current={now === keyOf({ kind: "post", siteId: p.siteId, id: p.id })} onOpen={onOpen} />)}</ul>
    </section>
  );
  return (
    <div class="words mini-settle-sm" key="left">
      <Head store={store} title="Left out by your words" sub="These posts did not come under New in the last two weeks. They wait under their sites." />
      <div class="words-to"><Button size="sm" onClick={() => store.go({ at: "words" })}>Change your words</Button></div>
      {state.left.length ? <Rows keys={[...today, ...before].map((p) => keyOf({ kind: "post", siteId: p.siteId, id: p.id }))}>{part("left-today", "Today", today)}{part("left-before", "Earlier", before)}</Rows> : <div class="end blank"><p class="end-title">Nothing is left out</p><p class="end-sub">Every new post came under New.</p></div>}
    </div>
  );
}

/** At the end of New: how much the words kept back, and the way to it. */
export function LeftLine({ store, state }: { store: Store; state: State }) {
  const line = leftLine(state.left);
  return line ? <Button kind="ghost" size="sm" class="to-left" onClick={() => store.go({ at: "left" })}>{line}</Button> : null;
}
