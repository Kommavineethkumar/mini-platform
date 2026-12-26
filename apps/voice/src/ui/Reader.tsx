// Read aloud: a start screen that takes pasted text and shows what there is to go on with, and the reader itself: the text in sentences,
// the spoken one marked and kept in view, and one bar with Play. What reads lives in useReader.ts, so leaving this page does not stop it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject, VNode } from "preact";
import { mini } from "@mini/sdk";
import { ago, arrive, Banner, Button, Icon, IconButton, LinkButton, MenuItem, Popover, reducedMotion, Select, TextArea, textPx, personActed, SETTLE_SM, settle, useListMotion } from "@mini/kit";
import { appLabel, isOnlyAddress, lengthSaid, minutesLeft, ONLY_ADDRESS, readPasted, type Block, type Readable, type ToRead } from "../core/readAloud";
import { isReading, type ReadingState } from "../core/reading";
import { KEPT_DAYS, type KeptPlace } from "../core/readKept";
import { useKeepFocus } from "@mini/kit/src/keepFocus";
import { UpNext } from "./UpNext";
import { READ_RATES, type OpenText, type Reader as ReaderState } from "./useReader";
import { sendTo } from "./sendTo";
import { GO_KEY, goTitle, isGo } from "./goKey";
import { KeepAs } from "./WriteDown";
import { BEFORE_MAX, dayNamed, keepRequest, wordsAt } from "../core/keepThis";
import { sourceOpenLabel, sourceView, type SourceRef } from "@mini/sdk/source";
import { installable } from "../core/installs";
import type { Host } from "../platform/host";
import "./reader.css";

const openModels = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });

type Packs = Pick<Host, "packs">;
export function ReadAloud({ reader, host, lost = null, onLost = () => {}, onVoice, onDownload }: { reader: ReaderState; host: Packs; lost?: { source?: SourceRef } | null; onLost?: () => void; /** Open the setting that picks the voice. */ onVoice: () => void; /** Open the list of voices that can be downloaded. */ onDownload: () => void }) {
  const none = reader.hasVoice === false ? <NeedsVoice reader={reader} host={host} onDownload={onDownload} /> : null;
  const [adding, setAdding] = useState(false);
  // A text that a press opened, or put in the place of another, settles; one that follows by itself is simply there.
  const page = useRef<HTMLDivElement>(null), at = reader.text && reader.state ? reader.text.id : "", was = useRef(at);
  useLayoutEffect(() => {
    if (was.current === at) return;
    const el = was.current && at ? page.current?.querySelector<HTMLElement>(".rd-one") : page.current;
    was.current = at;
    if (el && !reader.coming && personActed()) settle(el, SETTLE_SM);
    // Close goes with the text it closed: the keyboard goes on in the box for the next one.
    if (!at && document.hasFocus() && (!document.activeElement || document.activeElement === document.body)) page.current?.querySelector<HTMLElement>(".vcard textarea, .vcard button")?.focus({ preventScroll: true });
  }, [at]);
  if (!reader.text || !reader.state) return <ReadStart page={page} reader={reader} none={none} lost={lost} onLost={onLost} />;
  // What is up next stands outside the text's own part, which starts afresh with each text.
  return (
    <div ref={page} class="vbody reader">
      <ReaderView key={reader.text.id} reader={reader} text={reader.text} state={reader.state} none={none} onVoice={onVoice} onAdd={() => setAdding(true)} />
      <UpNext reader={reader} adding={adding} onAdding={setAdding} />
    </div>
  );
}

/** Nothing here can speak (Linux has no voice of its own, for one): what to do about it, in the place of a Play that could not work. */
function NeedsVoice({ reader, host, onDownload }: { reader: ReaderState; host: Packs; onDownload: () => void }) {
  const [canDownload, setCanDownload] = useState(false);
  useEffect(() => {
    let live = true;
    void host.packs().then((p) => { if (live) setCanDownload(installable({ ...p, items: p.items.filter((x) => x.role === "speak") })); }, () => { /* a provider is the way then */ });
    // Back from Settings, a voice may be there.
    const look = () => reader.lookForVoice();
    look();
    window.addEventListener("focus", look);
    const off = mini.on("visibility", (v) => { if (v !== false) look(); });
    return () => { live = false; window.removeEventListener("focus", look); off(); };
  }, []);
  return (
    <section class="vcard rd-novoice" aria-label="No voice to read with">
      <div class="rowflex">
        <span class="rd-tile" aria-hidden="true"><Icon name="speaker" size={18} /></span>
        <div class="grow wide">
          <h2 class="title">Mini needs a voice to read aloud</h2>
          <p class="sub">{canDownload ? "This computer has none of its own. Download one, and what it reads never leaves this computer." : "This computer has none of its own. Add an AI service that can speak, such as OpenAI, in Settings › Agent › Models. What it reads is sent there."}</p>
        </div>
        {canDownload
          ? <Button size="sm" kind="primary" icon="download" onClick={onDownload}>Download a voice</Button>
          : <Button size="sm" kind="primary" icon="gear" onClick={openModels}>Open Models</Button>}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ start

function ReadStart({ page, reader, none, lost, onLost }: { page: RefObject<HTMLDivElement>; reader: ReaderState; none: VNode | null; /** Something kept led back to a text that is gone, and where that text came from. */ lost: { source?: SourceRef } | null; onLost: () => void }) {
  const kept = useRef<HTMLUListElement>(null);
  useListMotion(kept, reader.kept.map((p) => p.id));
  // A text taken off the list goes with its button: the keyboard goes to the one in its place, or to the box above.
  useKeepFocus(page, ({ at }) => { const left = page.current?.querySelectorAll<HTMLElement>(".read-kept li > .ib") ?? []; return left[Math.min(at, left.length - 1)] ?? page.current?.querySelector<HTMLElement>(".vcard textarea, .vcard button"); }, { rows: ".read-kept li", only: ".read-kept" });
  const [gone, setGone] = useState(""), [wrong, setWrong] = useState("");
  const removed = reader.gone?.list === "kept" ? reader.gone : null, long = lengthSaid(reader.draft, reader.rate);
  const go = () => {
    if (isOnlyAddress(reader.draft)) { setWrong(ONLY_ADDRESS); return; }
    const what = readPasted(reader.draft);
    if (!what) return;
    reader.open(what, { play: true });
    reader.setDraft("");
  };
  const goOn = async (p: KeptPlace) => { setGone(""); if (!(await reader.openKept(p))) setGone(`“${p.title}” is no longer kept here. Send it to Voice again to hear it.`); };
  return (
    <div ref={page} class="vbody read-start">
      {lost && <Banner role="status" onDismiss={onLost} {...(lost.source ? { action: <Button size="sm" onClick={() => { const { source } = lost; onLost(); if (source) mini.ui.openView(sourceView(source)); }}>{sourceOpenLabel(lost.source)}</Button> } : {})}>
        That text is no longer kept in Voice.{lost.source ? " It is still where it came from." : ""}
      </Banner>}
      {none ?? <form class="vcard" aria-label="Read something aloud" onSubmit={(e) => { e.preventDefault(); go(); }} onKeyDown={(e) => { if (isGo(e)) { e.preventDefault(); go(); } }}>
        <div>
          <h2 class="title">Read something aloud</h2>
          <p class="sub">Paste a text and Mini reads it to you. From another app, choose Send to… and pick Read aloud.</p>
        </div>
        <TextArea ariaLabel="Text to read aloud" rows={6} resizable value={reader.draft} onInput={(t) => { setWrong(""); reader.setDraft(t); }} placeholder="Paste or type a text" error={wrong} />
        <div class="btns"><Button type="submit" kind="primary" icon="play" disabled={!reader.draft.trim()} shortcut={GO_KEY} title={goTitle("Read aloud")}>Read aloud</Button>{long && <span class="sub num">{long}</span>}</div>
        {reader.busy && reader.draft.trim() !== "" && <p class="sub">Mini is listening or talking. The text opens now, and you press Play when that is over.</p>}
      </form>}
      <UpNext reader={reader} start={!none} />
      {(reader.kept.length > 0 || removed) && (
        <>
          <div class="hist-head"><h3 class="cap" id="read-kept">Go on listening</h3></div>
          <ul ref={kept} class="history read-kept" aria-labelledby="read-kept">
            {reader.kept.map((p) => (
              <li key={p.id} data-flip-key={p.id}>
                <button type="button" class="read-row" onClick={() => void goOn(p)}>
                  <span class="q">{p.title}</span>
                  <span class="faint num read-where">{p.from ? `From ${appLabel(p.from)} · ` : ""}Sentence {p.at + 1} of {p.of} · {ago(p.when)}</span>
                </button>
                <IconButton icon="trash" label={`Remove “${p.title}”`} onClick={() => reader.forget(p)} />
              </li>
            ))}
          </ul>
          {removed && <p class="un-said sub mini-settle-sm"><span class="un-gone"><span class="ell" title={removed.title} role="status">Removed “{removed.title}”.</span></span><LinkButton size="inline" onClick={() => { void reader.putBack(); (page.current?.querySelector<HTMLElement>(".read-kept .read-row") ?? page.current?.querySelector<HTMLElement>(".vcard textarea, .vcard button"))?.focus({ preventScroll: true }); }}>Undo</LinkButton></p>}
          <p class="sub read-note">Kept on this device until you reach the end, for {KEPT_DAYS} days at most.</p>
        </>
      )}
      <p class="hist-status faint" role="status" aria-live="polite">{gone}</p>
    </div>
  );
}

// ------------------------------------------------------------------ the text

/** What is said when something changes: the state, never the text, which the voice itself is reading. */
export function readingSaid(s: ReadingState, of: number): string {
  switch (s.phase) {
    case "starting": case "playing": return "Reading aloud.";
    case "paused": return `Paused at sentence ${s.at + 1} of ${of}.`;
    case "done": return "Finished reading.";
    default: return "";
  }
}

/** The quiet line under the controls: why it is not reading, else how far it is. */
export function readingLine(s: ReadingState, doc: Readable, rate: number, busy: boolean, coming = false): string {
  if (coming) return "Up next, in a moment.";
  if (busy) return "Mini is listening or talking. Press Play when that is over.";
  if (s.phase === "paused" && s.why === "talking") return "Paused when Mini started listening or talking. Press Play to go on.";
  if (s.phase === "paused" && s.why === "stopped") return "Stopped. Press Play to go on from here.";
  if (s.phase === "done") return "That was all of it.";
  const min = Math.ceil(minutesLeft(doc.sentences, s.at, rate));
  return `Sentence ${s.at + 1} of ${doc.sentences.length} · ${min <= 1 ? "about a minute" : `about ${min} minutes`}${s.at > 0 ? " left" : ""}`;
}

/** What Voice was given, when that is not the whole thing. */
export function givenLine(what: ToRead, doc: Readable): string {
  if (what.page) return what.page.excerpt ? `From ${what.page.host}. Voice was given the title and a passage of this page, not the whole page.` : `From ${what.page.host}. Voice was given only the title of this page.`;
  return doc.cut ? "This text is very long. Voice reads the first part of it." : "";
}

function BlockView({ b, now }: { b: Block; /** The marked sentence among this block's own, or -1. */ now: number }) {
  if (b.kind === "code") return <pre class="rd-code" title="Code is shown, not read aloud">{b.code}</pre>;
  // Each sentence is followed by a space, so copied text and a screen reader keep the words apart.
  const words = b.sentences.map((s, i) => <span key={i}><span class="rd-s" data-i={b.from + i} data-now={i === now ? "" : undefined} aria-current={i === now ? "true" : undefined}>{s.text}</span> </span>);
  switch (b.kind) {
    case "title": return <h2 class="rd-title">{words}</h2>;
    case "heading": return <h3 class="rd-h">{words}</h3>;
    case "quote": return <blockquote class="rd-quote">{words}</blockquote>;
    case "item": return <p class="rd-item" data-depth={b.depth || undefined}><span class="rd-mark">{b.mark}</span><span>{words}</span></p>;
    default: return <p>{words}</p>;
  }
}

/** The blocks as nodes. A long text has thousands of them and only one changes when the voice moves on: the others are the same nodes. */
function useBlocks(doc: Readable, now: number): VNode[] {
  const cache = useRef<{ doc: Readable; at: number[]; nodes: VNode[] } | null>(null);
  if (cache.current?.doc !== doc) cache.current = { doc, at: [], nodes: [] };
  const c = cache.current;
  return doc.blocks.map((b, i) => {
    const own = now >= b.from && now < b.from + b.sentences.length ? now - b.from : -1;
    const kept = c.nodes[i];
    if (kept && c.at[i] === own) return kept;
    const node = <BlockView key={i} b={b} now={own} />;
    c.at[i] = own; c.nodes[i] = node;
    return node;
  });
}

/** "Keep this": the sentence that was being read when it was pressed, and one press on what it becomes. The reading goes on meanwhile. */
function KeepThis({ text, at, onClose }: { text: OpenText; at: number; /** `said`: what became of it, "" when it was put away. */ onClose: (said: string) => void }) {
  const [before, setBefore] = useState(0);
  const box = useRef<HTMLElement>(null);
  const words = wordsAt(text.doc, at, before);
  const start = () => box.current?.querySelector<HTMLElement>("fieldset button");
  useEffect(() => { start()?.focus({ preventScroll: true }); }, []);
  // "Add the sentence before" goes once there is no more to add, and Escape was not heard after that.
  useKeepFocus(box, start);
  return (
    <section ref={box} class="rd-keep" aria-label="Keep this" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(""); } }}>
      <div class="rd-keep-t"><q>{words}</q><IconButton icon="x" size={13} label="Close" onClick={() => onClose("")} /></div>
      <div class="rd-keep-b">
        <KeepAs text={words} when={dayNamed(words, Date.now()) ?? null} request={(to) => keepRequest(to, words, text.what, text.name, at, Date.now())} onDone={onClose} />
        {before < Math.min(BEFORE_MAX, at) && <LinkButton size="inline" onClick={() => setBefore(before + 1)}>Add the sentence before</LinkButton>}
      </div>
    </section>
  );
}

/** A person who scrolls to read ahead is left alone this long before the text follows the voice again. */
const HANDS_OFF_MS = 4000;

const inField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || !!t.closest("input, textarea, select, [role=tablist], [role=menu], [role=listbox]"));

function ReaderView({ reader, text, state: s, none, onVoice, onAdd }: { reader: ReaderState; text: OpenText; state: ReadingState; /** Shown in the place of the controls when nothing here can speak. */ none: VNode | null; onVoice: () => void; /** Read another text after this one. */ onAdd: () => void }) {
  const { doc, reading, what } = text;
  const body = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const on = isReading(s) || reader.coming, app = appLabel(what.from);
  /** The sentence that is being kept, and what became of the last one. */
  const [keeping, setKeeping] = useState<number | null>(null), [keptSaid, setKeptSaid] = useState("");
  useEffect(() => { if (!keptSaid) return; const t = setTimeout(() => setKeptSaid(""), 6000); return () => clearTimeout(t); }, [keptSaid]);
  const marked = s.phase === "done" || (s.phase === "ready" && s.at === 0) ? -1 : s.at;
  const blocks = useBlocks(doc, marked);

  // The one thing to do here is Play. (Where nothing can be read right now, the text itself.)
  // Asked again when it turns out whether anything can speak, unless the person has moved on to something else.
  const placed = useRef<Element | null>(null);
  useEffect(() => {
    const at = document.activeElement;
    // Nor from what they are doing in the list below, or from anything when this text opened by itself after another.
    const busyThere = placed.current ? at !== placed.current : reader.coming || !!at?.closest(".un");
    if (busyThere && at !== document.body) return;
    const to = bar.current?.querySelector<HTMLElement>(".rd-play:not(:disabled)") ?? body.current;
    to?.focus({ preventScroll: true });
    placed.current = to ?? null;
  }, [reader.hasVoice]);

  // Keep the spoken sentence in view, near the upper third; never while the person is scrolling through the text. Somebody who scrolled it
  // out of sight is reading ahead or looking something up: the text stays where they put it until they ask for the voice's place, move
  // it, or the voice gets to where they are.
  const hands = useRef(0), [away, setAway] = useState<"" | "up" | "down">("");
  /** Where the spoken sentence is: "" when any of it is in sight. */
  const whereIsIt = (): "" | "up" | "down" => {
    const b = body.current?.getBoundingClientRect(), r = body.current?.querySelector("[data-now]")?.getBoundingClientRect();
    return !b || !r || !b.height ? "" : r.bottom <= b.top ? "up" : r.top >= b.bottom ? "down" : "";
  };
  const touched = () => { hands.current = Date.now(); };
  // A wheel or a finger goes on scrolling for a moment by itself, and each step of that is still the person's. The text's own scrolling is not.
  const scrolled = () => { if (Date.now() - hands.current > 600) return; touched(); setAway(whereIsIt()); };
  const bring = () => {
    const box = body.current, el = box?.querySelector<HTMLElement>("[data-now]");
    if (!box || !el) return;
    box.scrollTo?.({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight * 0.3, behavior: reducedMotion() ? "auto" : "smooth" });
  };
  const pageEl = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const b = pageEl.current?.querySelector<HTMLElement>(".rd-back"); if (b) arrive(b); }, [!away]);
  /** Follow the voice again. */
  const follow = () => { hands.current = 0; setAway(""); };
  const toPlace = () => { follow(); bring(); bar.current?.querySelector<HTMLElement>(".rd-play:not(:disabled)")?.focus({ preventScroll: true }); };
  useLayoutEffect(() => {
    const box = body.current, el = box?.querySelector<HTMLElement>("[data-now]");
    if (!box || !el || Date.now() - hands.current < HANDS_OFF_MS) return;
    if (away) { const at = whereIsIt(); setAway(at); if (at) return; }
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.top >= b.top + 24 && r.bottom <= b.bottom - b.height * 0.25) return;
    bring();
  }, [marked]);

  const canKeep = marked >= 0 && !reader.coming;
  const keep = () => { if (!canKeep) return; reader.keepPlace(); setKeptSaid(""); setKeeping(marked); };
  const keepDone = (said: string) => { setKeeping(null); setKeptSaid(said); bar.current?.querySelector<HTMLElement>(".rd-keepit")?.focus({ preventScroll: true }); };
  /** Play goes on at the voice's place, so that is where the text goes. Pause leaves it alone. */
  const toggle = () => { if (!on && away) { follow(); bring(); } reader.toggle(); };
  const step = (to: "back" | "forward") => { follow(); reading[to](); };
  const live = useRef({ busy: reader.busy, can: !none, on, keep, toggle, step });
  live.current = { busy: reader.busy, can: !none, on, keep, toggle, step };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || inField(e.target)) return;
      if (e.key === " ") {
        // A focused button already takes Space as its own press.
        if (e.target instanceof HTMLElement && e.target.closest("button, a, summary")) return;
        e.preventDefault();
        if (!e.repeat && (live.current.on || (!live.current.busy && live.current.can))) live.current.toggle();
      } else if (e.key === "ArrowRight") { e.preventDefault(); live.current.step("forward"); } else if (e.key === "ArrowLeft") { e.preventDefault(); live.current.step("back"); } else if (e.key.toLowerCase() === "k") { e.preventDefault(); live.current.keep(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [reading]);

  const press = (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest?.("[data-i]");
    // Selecting words to copy is not a press on them.
    if (!el || (window.getSelection?.()?.toString() ?? "") !== "") return;
    const i = Number(el.getAttribute("data-i"));
    if (!Number.isInteger(i)) return;
    follow();
    if (reader.busy || none) reading.goTo(i); else reading.playFrom(i);
    // Space and the arrows go on from the button that says what they do, not from a ring around the whole text.
    bar.current?.querySelector<HTMLElement>(".rd-play:not(:disabled)")?.focus({ preventScroll: true });
  };
  const { back, from } = what;
  const goBack = back && from ? () => { try { mini.ui.openView({ app: from, view: back.view, params: back.params }); } catch { mini.ui.toastError(`${app} could not be opened from here.`); } } : null;
  const origin = <>From {app}{what.title && <span class="sr-only">: {what.title}</span>}</>;
  const given = givenLine(what, doc);
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  const play = on ? "Pause" : s.phase === "done" ? "Read again" : "Play";

  return (
    <div class="rd-one" data-phase={s.phase}>
      <div class="sr-only" role="status">{reader.coming ? `Up next: ${text.name}` : readingSaid(s, doc.sentences.length)}</div>
      <div class="rd-head">
        <div class="rd-from">{!app ? "Your text" : goBack ? <LinkButton size="inline" title={`Open it in ${app}`} onClick={goBack}>{origin}</LinkButton> : origin}</div>
        <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: r.right - 220, y: r.bottom + 4 }); }} />
        <Button size="sm" kind="ghost" onClick={reader.close}>Close</Button>
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={220} label="More" onClose={() => setMenu(null)}>
          <MenuItem icon="send" onClick={pick(() => void sendTo(text.name, what.page ? [what.text, what.page.url].filter((x) => x.trim()).join("\n\n") : what.text))}>Send to…</MenuItem>
          {s.at > 0 && s.phase !== "done" && <MenuItem icon="refresh" onClick={pick(() => reading.goTo(0))}>Start from the beginning</MenuItem>}
          {!none && s.phase !== "done" && <MenuItem icon="plus" onClick={pick(onAdd)}>Read another text next</MenuItem>}
          {!none && <MenuItem icon="speaker" onClick={pick(onVoice)}>Choose a voice</MenuItem>}
        </Popover>
      )}
      {given && <p class="sub rd-given">{given}</p>}
      <div ref={pageEl} class="rd-page">
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the arrow keys and Space do the same from anywhere on the page */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long text scrolls, so the keyboard has to reach it */}
      <section ref={body} class="rd-text" tabIndex={0} aria-label="Text" onClick={press} onWheel={touched} onTouchMove={touched} onScroll={scrolled}
        // The scroll bar is the box itself, and these keys scroll it when it has the keyboard.
        onPointerDown={(e) => { if (e.target === e.currentTarget) touched(); }} onKeyDown={(e) => { if (/^(Page|Home|End|ArrowUp|ArrowDown)/.test(e.key)) touched(); }}>
        {blocks}
      </section>
      {away && <Button size="sm" class="rd-back" icon={away} onClick={toPlace}>{on ? "Back to the voice" : "Back to your place"}</Button>}
      </div>
      {s.phase === "failed" && !none && (
        <Banner tone="warn" role="alert" action={<Button size="sm" onClick={onVoice}>Choose a voice</Button>}>
          {s.why === "voice" ? `${reader.sentTo || "The voice"} could not read this${s.detail ? `: ${s.detail.replace(/\.$/, "")}` : ""}. Try again, or choose another voice.`
            : "There was no sound. This device may have no voice installed. Try again, or choose another voice."}
        </Banner>
      )}
      {!none && keeping !== null && <KeepThis key={keeping} text={text} at={keeping} onClose={keepDone} />}
      {none ?? <div ref={bar} class="rd-bar">
        <div class="rd-line" aria-hidden="true"><i style={{ transform: `scaleX(${s.phase === "done" ? 1 : s.at / Math.max(1, doc.sentences.length)})` }} /></div>
        <div class="rd-ctl">
          <IconButton icon="left" label="Back a sentence" shortcut="ArrowLeft" disabled={s.at === 0 && s.phase !== "done"} onClick={() => step("back")} />
          <Button class="rd-play" kind="primary" icon={on ? "pause" : s.phase === "done" ? "refresh" : "play"} busy={s.phase === "starting"} disabled={(reader.busy || reader.hasVoice === null) && !on} onClick={toggle}>{play}</Button>
          <IconButton icon="right" label="Forward a sentence" shortcut="ArrowRight" disabled={s.phase === "done" || s.at >= doc.sentences.length - 1} onClick={() => step("forward")} />
          <span class="rd-gap" />
          {canKeep && <Button class="rd-keepit" kind="ghost" icon="bookmark" title="Keep the sentence being read as a note, a task or an event (K)" onClick={keep}>Keep this</Button>}
          <Select ariaLabel="Speed" width={textPx(76)} value={String(reader.rate)} options={READ_RATES.map((r) => ({ value: String(r), label: `${r}×` }))} onChange={(x) => reader.setRate(Number(x))} />
        </div>
        <p class="sub num rd-say"><span role="status">{keptSaid}</span>{!keptSaid && <>{readingLine(s, doc, reader.rate, reader.busy && !on, reader.coming)}{doc.code && s.phase !== "done" && " · Code is shown, not read"}</>}</p>
        {reader.sentTo && <p class="sub rd-say">Read by {reader.sentTo}. The text is sent there to be spoken.</p>}
      </div>}
    </div>
  );
}
