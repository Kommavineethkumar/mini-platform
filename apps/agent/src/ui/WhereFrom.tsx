// "Where does this come from?" and "Check against its sources" (an answer's ⋯ menu). A small panel that shows the passages of
// what the answer read which the selected words, or each sentence of the answer, share the most with: the source, the passage
// with the shared words marked, Open at that passage, and Save to Notes with the passage as a quote. All of it is worked out
// on this device from what the run stored (whereFromReads.ts, core/whereFrom.ts): no model is asked and nothing is read again.
//
// It says what was looked at and what was found there, never that something is true or false. The answer itself is not marked:
// a sentence is lit only while the person goes to it from the list.
import { Button, Icon, IconButton, Spinner, reducedMotion } from "@mini/kit";
import { parseSource, placedSource, sourceOpenLabel, sourceView } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { runPlace } from "../core/madeThings";
import { REF_ICON } from "../core/sources";
import type { Run } from "../core/types";
import { checkAnswer, indexReads, isFound, whereFrom, type CheckedSentence, type Origin, type Passage, type ReadText } from "../core/whereFrom";
import { SourceIcon } from "./AnswerLink";
import { toastError } from "./common";
import type { Controller } from "./controller";
import { onToNew } from "./keyFocus";
import { openClaimToNotes } from "./notesFromChat";
import { shownMasked } from "./numbersShown";
import { openFileAt } from "./openPlace";
import type { Picked } from "./whereFromAsk";
import { gatherReads, placesOf, type Gathered } from "./whereFromReads";
import "./whereFrom.css";

/** What the person asked about: the words they selected and where those stand on screen, or the whole answer. */
export type WhereAsk = ({ kind: "words" } & Picked) | { kind: "answer" };

interface Props {
  c: Controller;
  run: Run;
  /** The answer as Markdown. */
  reply: string;
  chat: { id: string; title: string };
  ask: WhereAsk;
  /** The answer's row in the thread, to find a sentence in. */
  item: () => HTMLElement | null;
  onClose: () => void;
}

type Result = { got: Gathered; whole: boolean; run: Run } & ({ origin: Origin } | { sentences: CheckedSentence[] });

const LIT = "ag-where";
/** Sources named when nothing was found, and sentences shown before the rest are counted. */
const PLACES = 6;
const SENTENCES = 8;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const turn = () => new Promise<void>((r) => { setTimeout(r, 0); });

async function look(c: Controller, run: Run, reply: string, ask: WhereAsk): Promise<Result> {
  // The panel is drawn before the work starts.
  await turn();
  const got = await gatherReads(run, { conv: c.state.conv, kv: c.store?.kv, getRun: async (id) => c.state.runs[id] ?? c.store?.getRun(id, { readOnly: true }) });
  const index = await indexReads(got.reads, turn);
  const base = { got, run, whole: index.whole && !got.elsewhere };
  return ask.kind === "words" ? { ...base, origin: whereFrom(ask.text, index) } : { ...base, sentences: await checkAnswer(reply, index, turn) };
}

// ---------------------------------------------------------------- finding a sentence in the page

const LETTER = /[\p{L}\p{N}]/u;

/** Where `text` stands in the answer as drawn, whatever marks, links and spaces lie between its words. */
export function rangeOf(root: Element, text: string): Range | undefined {
  const want = [...text.toLowerCase()].filter((ch) => LETTER.test(ch)).join("");
  if (!want) return undefined;
  const at: [Node, number][] = [];
  let all = "";
  for (const part of root.querySelectorAll(".msg-agent")) {
    const walk = document.createTreeWalker(part, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const value = n.nodeValue ?? "";
      for (let i = 0; i < value.length; i++) {
        const low = (value[i] ?? "").toLowerCase();
        if (low.length === 1 && LETTER.test(low)) { all += low; at.push([n, i]); }
      }
    }
  }
  const from = all.indexOf(want), a = at[from], b = at[from + want.length - 1];
  if (from < 0 || !a || !b) return undefined;
  const range = document.createRange();
  range.setStart(a[0], a[1]);
  range.setEnd(b[0], b[1] + 1);
  return range;
}

type Highlights = { highlights?: { set: (name: string, h: unknown) => void; delete: (name: string) => void } };
const unlight = () => (globalThis.CSS as unknown as Highlights | undefined)?.highlights?.delete(LIT);

/** Light some words of the answer. False where the engine has no text highlights. */
function light(range: Range): boolean {
  const Mark = (globalThis as { Highlight?: new (r: Range) => unknown }).Highlight;
  const lights = (globalThis.CSS as unknown as Highlights | undefined)?.highlights;
  if (!Mark || !lights) return false;
  lights.set(LIT, new Mark(range));
  return true;
}

/** Bring a sentence into the upper part of the thread, clear of the panel, and light it. */
function goTo(root: HTMLElement | null, text: string): boolean {
  unlight();
  const range = root && rangeOf(root, text);
  const block = range?.startContainer.parentElement?.closest<HTMLElement>("p, li, td, tr, h1, h2, h3, h4, blockquote") ?? range?.startContainer.parentElement;
  if (!range || !block) return false;
  if (!light(range)) { block.classList.add("ag-flash"); setTimeout(() => block.classList.remove("ag-flash"), 1200); }
  const scroller = block.closest<HTMLElement>(".ag-scroll");
  if (scroller) {
    const top = (range.getBoundingClientRect?.() ?? block.getBoundingClientRect()).top - scroller.getBoundingClientRect().top;
    scroller.scrollTo?.({ top: scroller.scrollTop + top - scroller.clientHeight * 0.18, behavior: reducedMotion() ? "auto" : "smooth" });
  }
  return true;
}

// ---------------------------------------------------------------- a passage

function Marked({ p }: { p: Passage }) {
  // A card or routing number is hidden here as it is in the steps, and then its letters no longer line up with the marks.
  const shown = shownMasked(p.text);
  if (shown !== p.text) return <>{shown}</>;
  const out: ComponentChildren[] = [];
  let last = 0;
  for (const [a, b] of p.marks) { out.push(p.text.slice(last, a), <mark key={a}>{p.text.slice(a, b)}</mark>); last = b; }
  return <>{out}{p.text.slice(last)}</>;
}

function PlaceIcon({ read }: { read: ReadText }) {
  if (read.ref?.kind === "page") return <SourceIcon url={read.ref.url} />;
  return <Icon name={read.ref ? REF_ICON[read.ref.kind] : "file"} size={12} />;
}

/** Open a read at a passage, where the run read it: the Browser and the Reader look for its words, and say so when they are no longer there. */
function open(c: Controller, read: ReadText, run: Run, passage?: string): void {
  if (!read.ref) { if (read.file) openFileAt(c, read.file, undefined, undefined, undefined, run); return; }
  const ref = parseSource({ ...read.ref, quote: passage?.replace(/^…|…$/g, "") });
  try { if (ref) c.mini.ui.openView(sourceView(placedSource(ref, runPlace(run)), c.mini.context) as never); } catch { toastError(c, "Could not open that source."); }
}

function PassageRow({ c, run, p, claim, chat, keep }: { c: Controller; run: Run; p: Passage; claim: string; chat: Props["chat"]; keep: boolean }) {
  const { from } = p;
  const name = shownMasked(from.name);
  const save = () => { const problem = openClaimToNotes(c, chat, claim, shownMasked(p.text), from.ref ?? name); if (problem) toastError(c, problem); };
  return (
    <li class="wf-hit">
      <div class="wf-from">
        <PlaceIcon read={from} />
        <span class="wf-name" title={name}>{name}</span>
        <span class="wf-how">{p.strength === "strong" ? "Close match" : "Some words match"}</span>
      </div>
      <blockquote class="wf-words"><Marked p={p} /></blockquote>
      {from.found && <p class="wf-line">From a list of search results. The page itself was not opened here.</p>}
      {p.missing.length > 0 && <p class="wf-line">Not in this passage: {p.missing.join(", ")}</p>}
      {(from.ref || from.file || keep) && (
        <div class="wf-acts">
          {(from.ref || from.file) && <Button size="sm" onClick={() => open(c, from, run, p.text)}>{from.ref ? sourceOpenLabel(from.ref) : "Open the file"}</Button>}
          {keep && <Button size="sm" kind="ghost" icon="note" onClick={save}>Save to Notes</Button>}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------- what was looked at

/** The sources there were to look through. A part that was not kept is said by name. */
function LookedAt({ c, r }: { c: Controller; r: Result }) {
  const places = placesOf(r.got.reads);
  const [all, setAll] = useState(false);
  if (!places.length) return null;
  const shown = all || places.length <= PLACES + 1 ? places : places.slice(0, PLACES);
  return (
    <>
      <h4 class="wf-head">What it read</h4>
      <ul class="wf-places">
        {shown.map(({ read, whole }, i) => (
          <li key={i}>
            <PlaceIcon read={read} />
            {read.ref ? <button type="button" class="sources-row" title={sourceOpenLabel(read.ref)} onClick={() => open(c, read, r.run)}>{shownMasked(read.name)}</button> : <span>{shownMasked(read.name)}</span>}
            {!whole && <span class="muted">{read.text ? "part of it saved" : "text not saved"}</span>}
          </li>
        ))}
      </ul>
      {shown.length < places.length && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, "div", ".wf-places button"); setAll(true); }}>{`Show ${places.length - shown.length} more`}</Button>}
    </>
  );
}

function Limits({ r }: { r: Result }) {
  return (
    <>
      {!r.whole && <p class="wf-line">{r.got.elsewhere && r.got.reads.every((x) => x.whole) ? "The assistant also used tools of its own. Mini has no text of those to look in." : "Mini could only look in the part of the text that was saved."}</p>}
      {r.got.wasPrivate && <p class="wf-line">A private tab was used for this answer, so nothing here can be opened or saved.</p>}
    </>
  );
}

function Words({ c, r, origin, text, chat }: { c: Controller; r: Result; origin: Origin; text: string; chat: Props["chat"] }) {
  const { passages, sentences, found } = origin;
  return (
    <>
      {passages.length === 0 ? (
        <>
          <p class="wf-say" role="status">Mini did not find this in what it read.</p>
          <p class="wf-line">It may be in other words, in another language, or something the assistant knew or worked out.</p>
          <LookedAt c={c} r={r} />
        </>
      ) : (
        <>
          <p class="visually-hidden" role="status">{plural(passages.length, "passage")} found</p>
          {sentences > 1 && <p class="wf-line">Found for {found} of the {sentences} sentences you selected.{found > passages.length ? ` The first ${passages.length} passages are here.` : ""}</p>}
          <ul class="wf-hits">{passages.map((p, i) => <PassageRow key={i} c={c} run={r.run} p={p} claim={text} chat={chat} keep={!r.got.wasPrivate} />)}</ul>
        </>
      )}
      <Limits r={r} />
    </>
  );
}

function SentenceRow({ s, open: isOpen, onPress, children }: { s: CheckedSentence; open?: boolean; onPress: () => void; children?: ComponentChildren }) {
  const row = useRef<HTMLLIElement>(null);
  // Its passages open under it: they come into view with it.
  useLayoutEffect(() => { if (isOpen) row.current?.scrollIntoView?.({ block: "nearest" }); }, [isOpen]);
  return (
    <li ref={row} class="wf-sentence">
      <button type="button" aria-expanded={isOpen} title="Show it in the answer" onClick={onPress}>{shownMasked(s.text)}</button>
      {s.missing.length > 0 && s.passages.length > 0 && <p class="wf-line">{s.missing.join(", ")} {s.missing.length === 1 ? "is" : "are"} not in the closest passage</p>}
      {children}
    </li>
  );
}

function Answer({ c, r, sentences, chat, item }: { c: Controller; r: Result; sentences: CheckedSentence[]; chat: Props["chat"]; item: Props["item"] }) {
  const [at, setAt] = useState<number>();
  const [all, setAll] = useState(false);
  const rows = sentences.map((s, i) => ({ s, i }));
  const found = rows.filter(({ s }) => isFound(s));
  // A figure or a name is what a person would want to look up, so those come first.
  const not = rows.filter(({ s }) => !isFound(s)).sort((a, b) => Number(b.s.exact) - Number(a.s.exact) || a.i - b.i);
  const shown = all || not.length <= SENTENCES + 1 ? not : not.slice(0, SENTENCES);
  const press = (i: number, s: CheckedSentence) => { setAt(at === i ? undefined : i); if (!goTo(item(), s.text)) unlight(); };
  const row = ({ s, i }: { s: CheckedSentence; i: number }) => (
    <SentenceRow key={i} s={s} onPress={() => press(i, s)} {...(s.passages.length ? { open: at === i } : {})}>
      {at === i && s.passages.length > 0 && <ul class="wf-hits">{s.passages.map((p, k) => <PassageRow key={k} c={c} run={r.run} p={p} claim={s.text} chat={chat} keep={!r.got.wasPrivate} />)}</ul>}
    </SentenceRow>
  );
  if (!sentences.length) return <p class="wf-say" role="status">There is no sentence here to look for.</p>;
  return (
    <>
      <p class="wf-say" role="status">{not.length ? `${found.length} of ${plural(sentences.length, "sentence")} ${found.length === 1 ? "was" : "were"} found in what it read.` : sentences.length === 1 ? "The sentence was found in what it read." : `All ${sentences.length} sentences were found in what it read.`}</p>
      <p class="wf-line">Mini compares words, so this does not say what is right or wrong. A sentence can be in other words, in another language, or something the assistant worked out.</p>
      <Limits r={r} />
      {not.length > 0 && (
        <>
          <h4 class="wf-head">Not found in what it read</h4>
          <ul class="wf-sentences">{shown.map(row)}</ul>
          {shown.length < not.length && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, "div", ".wf-sentences .wf-sentence > button"); setAll(true); }}>{`Show ${not.length - shown.length} more`}</Button>}
        </>
      )}
      {found.length > 0 && (
        <details class="wf-found">
          <summary>{`Found (${found.length})`}</summary>
          <ul class="wf-sentences">{found.map(row)}</ul>
        </details>
      )}
      <details class="wf-found"><summary>What it read</summary><LookedAt c={c} r={r} /></details>
    </>
  );
}

// ---------------------------------------------------------------- the panel

const GAP = 8;

export function WhereFrom({ c, run, reply, chat, ask, item, onClose }: Props) {
  const [r, setResult] = useState<Result | "failed">();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    let live = true;
    look(c, run, reply, ask).then((x) => { if (live) setResult(x); }, () => { if (live) setResult("failed"); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    // The words stay lit, no longer selected: the shell's card for a selection would come back over this panel.
    if (ask.kind === "words" && light(ask.range)) document.getSelection()?.removeAllRanges();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); close.current(); } };
    // Beside selected words it goes away with a press elsewhere, as a menu does. The check of a whole answer stays while the
    // person reads and scrolls; its Close button and Escape put it away.
    const away = (e: PointerEvent) => { const t = e.target as Node | null; if (ask.kind === "words" && t && !box.current?.contains(t)) close.current(); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away, true);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away, true); unlight(); };
  }, []);
  // By the selected words, on the side with more room; the check of an answer stands at the bottom, clear of the sentence it goes to.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => {
      const w = window.innerWidth, h = window.innerHeight, width = el.offsetWidth;
      const row = item()?.querySelector(".msg-agent")?.getBoundingClientRect();
      if (ask.kind === "answer") {
        const mid = row ? row.left + row.width / 2 : w / 2;
        el.style.left = `${Math.max(GAP, Math.min(w - width - GAP, mid - width / 2))}px`;
        el.style.bottom = `${GAP * 2}px`;
        el.style.maxHeight = `${Math.round(Math.min(440, h * 0.52))}px`;
        return;
      }
      const { left, top, bottom, width: across } = ask.at;
      const below = h - bottom - GAP * 2, above = top - GAP * 2, under = below >= Math.min(300, h * 0.4) || below >= above;
      el.style.left = `${Math.max(GAP, Math.min(w - width - GAP, left + across / 2 - width / 2))}px`;
      el.style.top = under ? `${Math.max(GAP, Math.min(bottom + GAP, h - 160))}px` : "";
      el.style.bottom = under ? "" : `${Math.max(GAP, h - top + GAP)}px`;
      el.style.maxHeight = `${Math.round(Math.max(150, Math.min(460, under ? below : above)))}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  const title = ask.kind === "words" ? "Where this comes from" : "This answer and its sources";
  return createPortal(
    <div ref={box} class="ag-where" data-kind={ask.kind} role="dialog" aria-label={title} tabIndex={-1}>
      <div class="wf-top"><h3>{title}</h3><IconButton icon="x" size={14} label="Close" onClick={onClose} /></div>
      <div class="wf-body">
        {ask.kind === "words" && <p class="wf-claim">{shownMasked(ask.text)}</p>}
        {r === undefined ? <p class="wf-line wf-wait" role="status"><Spinner label="" />Looking through what it read</p>
          : r === "failed" ? <p class="wf-say" role="alert">Mini could not read what was saved with this answer. Close this and try again.</p>
            : "origin" in r ? <Words c={c} r={r} origin={r.origin} text={ask.kind === "words" ? ask.text : ""} chat={chat} />
              : <Answer c={c} r={r} sentences={r.sentences} chat={chat} item={item} />}
        {r !== undefined && r !== "failed" && <p class="wf-foot">Looked up on this device. No model was asked.</p>}
      </div>
    </div>, document.body,
  );
}
