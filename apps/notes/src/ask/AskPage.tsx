// "Ask your notes" (labs): the question, the answer as a few sentences each beside the lines it rests on, and what was sent.
// Everything a model wrote is drawn as text and nothing else.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, IconButton, Spinner } from "@mini/kit";
import { onToNew } from "../keepFocus";
import { answerText, howMany, plural, unsureWords, type Part } from "./answer";
import type { Passage } from "./model";
import type { Asked } from "./useAsk";

/** Lines shown before "Show more". */
const FEW = 6;
type Since = (l: Passage) => "changed" | "gone" | null;
/** What the pointer or the keyboard is on: a sentence brings its lines forward, a line the sentences that rest on it. */
type Hot = { on: "part" | "line"; keys: readonly string[] } | null;

const dayWords = (ms: number): string => {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
};

/** One line of a note, quoted, with where it is from. `at` names this place on the page, to come back to. */
function Source({ l, at, since, again, hot, setHot, onOpen }: { l: Passage; at: string; since: Since; again?: boolean; hot?: boolean; setHot?: (h: Hot) => void; onOpen: (l: Passage, at: string) => void }) {
  const now = since(l);
  return (
    <button type="button" class={`ask-src${hot ? " on" : ""}${again ? " again" : ""}`} data-at={at} title={`Open “${l.note}” at this line`} onClick={() => onOpen(l, at)}
      onPointerEnter={setHot && (() => setHot({ on: "line", keys: [l.key] }))} onFocus={setHot && (() => setHot({ on: "line", keys: [l.key] }))}>
      {/* A line that is only the note's title is said once. */}
      {l.shown !== l.note && <span class="ask-quote">{l.shown}</span>}
      <span class="ask-from">
        <span class="ask-note">{l.note}{l.heading && <span class="ask-under"><span class="sr-only">, under </span>{l.heading}</span>}</span>
        {l.todo && <span>{l.todo === "done" ? "Done" : "Not done"}</span>}
        <span title={`Note last changed ${new Date(l.updatedAt).toLocaleDateString()}`}>{dayWords(l.updatedAt)}</span>
      </span>
      {now && <span class="ask-since">{now === "gone" ? "This note is not in your notes any more" : "This line has changed since"}</span>}
    </button>
  );
}

export function AskPage({ asked, typed, setTyped, compact, busy, notice, landing, since, ask, stop, openLine, onBack, onClose, save, write }: {
  asked: Asked | null; typed: string; setTyped: (q: string) => void; compact: boolean; busy: boolean;
  /** Something about the page itself went wrong, in words. */
  notice: string | null;
  /** The source to come back to, after its note was opened from here. */
  landing: string | undefined;
  since: Since;
  ask: (q: string) => void; stop: () => void; openLine: (l: Passage, at: string) => void; onBack: () => void; onClose: () => void;
  /** Make a note of the answer, or start one about the question; absent where notes are view only. */
  save?: () => Promise<boolean>; write?: () => Promise<boolean>;
}) {
  const root = useRef<HTMLElement>(null), box = useRef<HTMLTextAreaElement>(null), copyBox = useRef<HTMLTextAreaElement>(null);
  const [hot, setHot] = useState<Hot>(null);
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState("");
  const [saving, setSaving] = useState(false);
  // Back from a source: it is in view and has the keyboard. Opened fresh: the page itself, or the box when nothing was asked yet.
  useEffect(() => {
    const el = landing ? [...(root.current?.querySelectorAll<HTMLElement>(".ask-src") ?? [])].find((x) => x.dataset.at === landing) : undefined;
    if (el) { el.scrollIntoView?.({ block: "center" }); el.focus({ preventScroll: true }); }
    else if (!asked) box.current?.focus();
    else root.current?.focus();
  }, []);
  // The button that was pressed goes with the step it was for: the one that took its place gets the keyboard.
  const last = useRef<Element | null>(null);
  useEffect(() => {
    setAll(false); setSaid(""); setHot(null);
    if (last.current && !last.current.isConnected && (!document.activeElement || document.activeElement === document.body)) root.current?.querySelector<HTMLElement>(".ask-form button:not(:disabled)")?.focus({ preventScroll: true });
  }, [asked?.q, busy]);

  const same = !!asked && typed.trim().replace(/\s+/g, " ") === asked.q;
  const send = () => { if (typed.trim()) ask(typed); };
  const answer = asked?.phase === "answered" ? asked.answer : null;
  const answered = !!answer && answer.found !== "no" && answer.parts.length > 0;
  const none = !!answer && !answered;
  // "No", with the lines the model did name first.
  const near = none ? [...new Map([...(answer?.parts.flatMap((p) => p.lines) ?? []), ...(asked?.lines ?? [])].map((l) => [l.key, l])).values()].slice(0, FEW) : asked?.lines ?? [];

  const copy = async () => {
    if (!asked || !answer) return;
    const text = answerText(asked.q, answer);
    try {
      try { await navigator.clipboard.writeText(text); }
      catch { const ta = copyBox.current; if (!ta) throw new Error("no box"); ta.value = text; ta.select(); if (!document.execCommand("copy")) throw new Error("copy blocked"); }
      setSaid("Copied.");
    } catch { setSaid("Could not copy."); }
  };
  const make = (go: (() => Promise<boolean>) | undefined) => {
    if (!go || saving) return;
    setSaving(true);
    void go().then((ok) => { if (!ok) { setSaving(false); setSaid("The note was not made."); } });
  };
  const sources = (lines: readonly Passage[], name: string, title: ComponentChildren) => (
    <section class="ask-lines" aria-label={name}>
      {title}
      <ul>{(all ? lines : lines.slice(0, FEW)).map((l) => <li key={l.key}><Source l={l} at={`near:${l.key}`} since={since} onOpen={openLine} /></li>)}</ul>
      {!all && lines.length > FEW && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, ".ask-lines", "li button"); setAll(true); }}>Show {lines.length - FEW} more</Button>}
    </section>
  );
  // A line that two sentences rest on is quoted once, and named again beside the second.
  const quoted = new Set<string>();
  const partRow = (p: Part, i: number) => {
    const keys = p.lines.map((l) => l.key), on = hot?.on === "line" && keys.some((k) => hot.keys.includes(k));
    return (
      <li key={i} class={`ask-part${on ? " on" : ""}`} onPointerEnter={() => setHot({ on: "part", keys })} onPointerLeave={() => setHot(null)} onFocusOut={() => setHot(null)}>
        <div class="ask-say">
          <p>{p.text}</p>
          {p.unsure.length > 0 && <p class="ask-doubt"><Icon name="warn" size={12} /><span>{unsureWords(p)}</span></p>}
        </div>
        <div class="ask-rests">
          {p.lines.map((l) => { const again = quoted.has(l.key); quoted.add(l.key); return <Source key={l.key} l={l} at={`${i}:${l.key}`} since={since} again={again} hot={!!hot?.keys.includes(l.key)} setHot={setHot} onOpen={openLine} />; })}
        </div>
      </li>
    );
  };
  const working = asked && busy && (asked.phase === "looking" ? "Looking through your notes" : asked.phase === "words" ? "Asking your model for other words to look for" : `Your model is reading ${howMany(asked.sent)}`);

  return (
    <section ref={root} class="editor ask-page" aria-label="Ask your notes" tabIndex={-1} onFocusIn={(e) => { last.current = e.target as Element; }} data-mini-region="ask" data-mini-region-label="Ask your notes">
      <div class="bar" data-mini-region="ask/header" data-mini-region-label="Ask your notes header">
        {compact && <IconButton icon="left" label="Back to notes" onClick={onBack} />}
        <h2 class="grow">Ask your notes</h2>
        <IconButton icon="x" label={asked ? "Close this answer" : "Close"} onClick={onClose} />
      </div>
      {notice && <Banner tone="warn" layout="bleed">{notice}</Banner>}
      <div class="ask-scroll">
        <div class="ask-body">
          <form class="ask-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
            {/* As tall as its words: the copy behind it sets the height. */}
            <div class="ask-q" data-words={`${typed} `}>
              <textarea ref={box} rows={1} aria-label="Your question" placeholder="Ask in your own words" maxLength={400} value={typed} onInput={(e) => setTyped(e.currentTarget.value.replace(/\n/g, " "))}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (!e.repeat) send(); } }} />
            </div>
            {/* Two buttons, not one that changes: a press of Stop must not go on to submit. */}
            {busy && same ? <Button key="stop" icon="stop" onClick={stop}>Stop</Button>
              : <Button key="ask" type="submit" kind={asked && same ? undefined : "primary"} disabled={!typed.trim()}>{asked && same ? "Ask again" : "Ask"}</Button>}
          </form>
          {!asked && <p class="ask-about">Your question, and the lines of your notes that may answer it, go to the model you chose in Settings › Agent › Models. Nothing in your notes changes.</p>}
          {asked && !same && <p class="ask-about">Below is what was found for “{asked.q}”.</p>}
          {asked && asked.also.length > 0 && <p class="ask-about">Also looked for: {asked.also.join(", ")}</p>}
          {working && <p class="ask-working"><Spinner label="" color="currentColor" />{working}</p>}

          {answered && answer && (
            <>
              <ul class="ask-parts" aria-label="Answer">{answer.parts.map(partRow)}</ul>
              {answer.missing && <p class="ask-missing"><strong>Not in your notes:</strong> {answer.missing}</p>}
              {answer.left > 0 && <p class="ask-about">{plural(answer.left, "sentence")} left out, because no line in your notes backs {answer.left === 1 ? "it" : "them"}.</p>}
              <div class="ask-acts">
                {save && <Button icon="note" busy={saving} disabled={saving} onClick={() => make(save)}>Save as a note</Button>}
                <Button kind="ghost" icon="copy" onClick={() => void copy()}>Copy</Button>
                <span class="ask-said" role="status">{said}</span>
              </div>
            </>
          )}
          {none && asked && (
            <>
              <div class="ask-none">
                <h3>Your notes don't say</h3>
                <p>{answer?.missing || (near.length ? "The closest lines are below, and none of them answers it." : "No note has a line about this.")}</p>
                {write && <Button icon="plus" busy={saving} disabled={saving} onClick={() => make(write)}>Write a note about this</Button>}
                <span class="ask-said" role="status">{said}</span>
              </div>
              {near.length > 0 && sources(near, "The closest lines", <h3>The closest lines</h3>)}
            </>
          )}
          {asked?.phase === "lines" && <p class="ask-why"><Icon name="info" size={14} /><span>{asked.why}{near.length ? " These lines from your notes may answer it." : " No line was found on this device either."}</span></p>}
          {asked && !answer && near.length > 0 && sources(near, "Lines that may answer this", <h3>Lines that may answer this</h3>)}

          {asked?.wasSent && (
            <details class="ask-sent">
              <summary>{howMany(asked.sent)} {asked.sent.length === 1 ? "was" : "were"} sent to your model</summary>
              <ul>{asked.sent.map((l, i) => <li key={l.id}>{asked.sent[i - 1]?.noteId !== l.noteId && <span class="ask-sent-note">{l.note}</span>}<span class="ask-sent-line">{l.shown}</span></li>)}</ul>
            </details>
          )}
        </div>
      </div>
      <textarea ref={copyBox} class="sr-only" tabIndex={-1} aria-hidden="true" readOnly />
    </section>
  );
}
