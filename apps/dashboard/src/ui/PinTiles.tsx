// What other apps sent here, as tiles: a note whose lists stay lists and whose boxes can be ticked, and a page that opens in the
// Browser. Both end in a quiet "From Notes" that opens the thing itself when its app said how. While someone else may be looking
// (Presenting, the lock screen) neither shows what it holds, as with any private widget.
//
// A task, an event, a note or a chat is shown as it is now (core/livePins.ts): the task with its tick, the event as a countdown, the
// note with its own words, where a tick is a tick in the note. When the thing is gone the tile says so. Anything else is a copy, and
// says from when it is.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Checkbox, EmptyPanel, HiddenBody, Icon, LinkButton, Pill, ago } from "@mini/kit";
import { eventFigure } from "../core/countdown";
import { dueWords, eventFromPin, fileWords, liveLines, tickTask, type Live, type LiveKind, type LiveNote, type LiveTask } from "../core/livePins";
import { noteBody, noteLines, pinOf, pinTitle, progressOf, siteOf, type FilePin, type NotePin, type PagePin, type Pin } from "../core/pins";
import type { Instance } from "../core/types";
import type { Store } from "../store";
import { openLink, useScrollCue } from "./builtins";
import { CountFigure } from "./Countdown";
import { useStore } from "./ctx";
import { audience, redact } from "./Redacted";
import { InlineText, Markdown } from "./render";

/** Whether what a pin holds may be read by whoever is looking now. Subscribes to the audience. */
export function pinShown(): boolean { void audience.value; return redact({ kind: "markdown", markdown: "x" }, "private").level === "full"; }

const KIND_WORD: Record<LiveKind, string> = { task: "Task", event: "Event", note: "Note", chat: "Chat", file: "File" };
/** A pinned tile's own title, or nothing while it must not show (the card then says Note or Page). A task's title stands beside its tick, so its card says Task. */
export function pinHeading(store: Store, inst: Instance): string | undefined {
  const p = store.pins.current(inst);
  if (!p || !pinShown()) return undefined;
  return inst.title ?? (store.pins.refOf(inst)?.k === "task" ? KIND_WORD.task : pinTitle(p));
}
/** "2 of 5 done" beside a list's title. */
export function pinCount(store: Store, inst: Instance): string | undefined {
  const k = store.pins.refOf(inst)?.k;
  if (k === "task" || k === "event" || k === "file" || store.pins.now(inst)?.s === "gone") return undefined;
  const p = store.pins.current(inst), n = p?.kind === "note" ? progressOf(p.text) : undefined;
  return n && pinShown() ? `${n.done} of ${n.all} done` : undefined;
}

export function PinTile({ inst }: { inst: Instance }) {
  const store = useStore();
  const pin = useMemo(() => pinOf(inst), [inst.ref, inst.input]);
  useEffect(() => { store.pins.learnNames(inst); }, [inst.id]);
  if (!pin) return <EmptyPanel size="compact" fill icon={null} title="What was pinned here can't be read any more." />;
  if (!pinShown()) return <HiddenBody text="Hidden while someone else may be looking" />;
  if (pin.kind === "page") return <PageTile inst={inst} pin={pin} store={store} />;
  const ref = store.pins.refOf(inst), now = store.pins.now(inst);
  if (pin.kind === "file") return now?.s === "gone" ? <Gone inst={inst} pin={pin} kind="file" store={store} /> : <FileTile pin={pin} now={now} store={store} />;
  if (ref && now?.s === "gone") return <Gone inst={inst} pin={pin} kind={ref.k} store={store} />;
  if (ref?.k === "task") return <TaskTile inst={inst} pin={pin} now={now} store={store} />;
  if (ref?.k === "event") return <EventTile inst={inst} pin={pin} day={ref.day} now={now} store={store} />;
  return <NoteTile inst={inst} pin={pin} now={now} store={store} />;
}

const day = (t: number, now: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(new Date(t).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
/** "Copied Dec 24": what a copy says of itself. */
const copied = (pin: Pin, now: number): string | undefined => (pin.at ? `Copied ${day(pin.at, now)}` : undefined);

/** The foot of a pinned tile: the way back on one side, one muted fact on the other. */
function From({ store, pin, children }: { store: Store; pin: Pin; children?: ComponentChildren }) {
  const app = store.pins.appName(pin.from), fact = children ? <span class="pin-ticks">{children}</span> : null;
  if (!pin.from || (!app && !pin.back)) return fact ? <div class="wv-foot pin-foot">{fact}</div> : null;
  const words = app ? `From ${app}` : "Open where it came from";
  return (
    <div class="wv-foot pin-foot">
      {pin.back ? <LinkButton tone="muted" trailingIcon="right" label={app ? `${words}: open “${pinTitle(pin)}”` : undefined} onClick={() => store.pins.openSource(pin)}>{words}</LinkButton> : <span>{words}</span>}
      {fact}
    </div>
  );
}

const takeOff = (store: Store, inst: Instance) => { const title = store.titleOf(inst); store.remove(inst.id, title); store.did(`${title} removed.`); };

const GONE: Record<LiveKind, (app: string) => string> = {
  task: () => "It isn't on this board any more.", event: (app) => `It isn't on ${app} any more.`, note: (app) => `It was deleted in ${app}, or is in its Trash.`, chat: () => "That chat is gone.", file: () => "It was moved, renamed or deleted.",
};
/** The thing itself is gone. What was sent can still be worth keeping, so a note offers that beside Remove. */
function Gone({ inst, pin, kind, store }: { inst: Instance; pin: NotePin | FilePin; kind: LiveKind; store: Store }) {
  const app = store.pins.appName(pin.from) ?? "its app";
  if (store.fixed.value) return <EmptyPanel size="compact" fill icon={null} title={GONE[kind](app)} />;
  return (
    <div class="wv pin-gone" role="status">
      <p class="pin-gone-t">{kind === "task" ? <b>{pinTitle(pin)}</b> : null}{GONE[kind](app)}</p>
      <div class="pin-gone-b">
        <Button size="sm" onClick={() => takeOff(store, inst)} label={`Remove ${pinTitle(pin)} from the Dashboard`}>Remove</Button>
        {kind === "note" && <Button size="sm" kind="ghost" onClick={() => store.pins.keepCopy(inst)}>Keep the copy</Button>}
      </div>
    </div>
  );
}

/** The task as the board has it: its tick, its words, when it is due and the column it stands in. */
function TaskTile({ inst, pin, now, store }: { inst: Instance; pin: NotePin; now?: Live; store: Store }) {
  const t = now?.s === "ok" && now.k === "task" ? now : undefined;
  const [busy, setBusy] = useState(false);
  const title = t?.title ?? pinTitle(pin), due = t && !t.done ? dueWords(t.due, store.minute.value) : undefined, tick = t && tickTask(t);
  const finish = async (task: LiveTask) => {
    const a = tickTask(task);
    if (!a || busy) return;
    setBusy(true);
    try { await store.runAction(inst.id, a); } finally { setBusy(false); }
  };
  return (
    <div class="wv pin-task" data-done={t?.done ? "" : undefined}>
      <div class="wv-main pin-task-main">
        {tick && t ? <button type="button" class="wv-tick" data-busy={busy ? "" : undefined} disabled={busy} aria-label={`Mark done: ${title}`} title="Mark done" onClick={() => void finish(t)}><Icon name="check" size={10} stroke={2.4} /></button>
          : <span class="wv-tick" data-on={t?.done ? "" : undefined} aria-hidden="true">{t?.done && <Icon name="check" size={10} stroke={2.4} />}</span>}
        <div class="pin-task-tx">
          <button type="button" class="pin-task-t" aria-label={`Open ${title}`} onClick={() => store.pins.openSource(pin)}>{title}</button>
          <span class="pin-task-m">
            {t?.done ? <span>Done</span> : <>{t?.column && <Pill>{t.column}</Pill>}{due && <span data-tone={due.tone}>{due.text}</span>}{t?.blocked && <span>Waits for another task</span>}</>}
            {!t && now?.s === "away" && <span>As it was when you pinned it</span>}
          </span>
        </div>
      </div>
      <From store={store} pin={pin}>{t?.done && !store.fixed.value ? <LinkButton size="inline" tone="muted" label={`Remove ${title} from the Dashboard`} onClick={() => takeOff(store, inst)}>Remove</LinkButton> : now?.s === "away" ? "Couldn't check just now" : undefined}</From>
    </div>
  );
}

/** The event as a countdown. Schedule says when it is now; while it can't be asked, the day and time that were sent stand. */
function EventTile({ inst, pin, day: on, now, store }: { inst: Instance; pin: NotePin; day: string; now?: Live; store: Store }) {
  const e = now?.s === "ok" && now.k === "event" ? now : undefined, clock = store.minute.value;
  const f = eventFigure(e ?? eventFromPin(pin, { day: on }, pin.at ?? clock), clock), title = pinTitle(store.pins.current(inst) ?? pin);
  const app = store.pins.appName(pin.from) ?? "its app";
  return (
    <CountFigure figure={{ ...f, line: `${f.line}${e?.repeats ? " · repeats" : ""}` }} title={title} label={`Open ${title} in ${app}`} onOpen={() => store.pins.openSource(pin)}
      note={now?.s === "away" ? `Couldn't check ${app} just now` : undefined} onRemove={f.over && !store.fixed.value ? () => takeOff(store, inst) : undefined} />
  );
}

const RUN_PILL = { running: { kind: "ok", text: "Working now" }, waiting: { kind: "warn", text: "Waiting for you" }, error: { kind: "danger", text: "Stopped on a problem" } } as const;

function NoteTile({ inst, pin, now, store }: { inst: Instance; pin: NotePin; now?: Live; store: Store }) {
  const note: LiveNote | undefined = now?.s === "ok" && now.k === "note" ? now : undefined, shown = note ? store.pins.current(inst) as NotePin : pin;
  const run = now?.s === "ok" && now.k === "chat" ? now.run : undefined;
  const lines = useMemo(() => (note ? liveLines(note) : noteLines(noteBody(pin))), [pin, note]);
  const scroller = useScrollCue<HTMLDivElement>([shown.text, inst.size]);
  let check = -1;
  const boxes = lines.some((l) => l.t === "check"), clock = store.minute.value, app = store.pins.appName(pin.from);
  const about = store.pins.refOf(inst)?.k === "note";
  const fact = run ? <Pill kind={RUN_PILL[run].kind} dot>{RUN_PILL[run].text}</Pill>
    : note ? `Changed ${ago(note.updatedAt).toLowerCase()}`
    : about && now?.s === "away" ? [copied(pin, clock), `couldn't check ${app ?? "its app"} just now`].filter(Boolean).join(", ")
    : about && !now ? undefined
    : [copied(pin, clock), boxes ? "ticks stay on this tile" : ""].filter(Boolean).join(", ").replace(/^t/, "T") || undefined;
  return (
    <div class="wv pin-note">
      <div class="wv-main dash-scroll" ref={scroller}>
        {lines.map((l) => {
          if (l.t === "md") return <Markdown key={l.at} src={l.text} breaks />;
          if (l.t === "item") return <div key={l.at} class="pin-li" style={{ "--depth": l.depth }}><span class="pin-mark num" aria-hidden="true">{l.mark}</span><span><InlineText src={l.text} /></span></div>;
          const nth = ++check;
          // Ticks go where they are kept: in the note itself, or on a copy.
          return <div key={l.at} class="pin-li pin-check" data-done={l.done ? "" : undefined} style={{ "--depth": l.depth }}><Checkbox checked={l.done} label={<InlineText src={l.text || "(empty)"} />} onChange={(on) => (about ? store.pins.tickInNote(inst, note, l, on) : store.pins.tick(inst.id, nth, on))} /></div>;
        })}
        {shown.cut && <p class="muted pin-cut">{app ? `The rest is in ${app}.` : "The rest is where this came from."}</p>}
      </div>
      <From store={store} pin={shown}>{fact}</From>
    </div>
  );
}

/** A file of the workspace as it is now: the picture itself, the first lines of one that is words, else what it is and how large. */
function FileTile({ pin, now, store }: { pin: FilePin; now?: Live; store: Store }) {
  const f = now?.s === "ok" && now.k === "file" ? now : undefined, title = pinTitle(pin), say = f ? fileWords(pin.path, f.kind, f.size) : undefined;
  const code = f?.text !== undefined && f.kind !== "markdown" && !/\.(?:txt|text|csv|tsv)$/i.test(pin.path);
  return (
    <div class="wv pin-file" data-shows={f?.picture ? "picture" : f?.text ? "text" : undefined}>
      <button type="button" class="pin-open" title={pin.path} aria-label={`Open ${title}${say ? `, ${say}` : ""}`} onClick={() => store.pins.openFile(pin)}>
        {f?.picture ? <img class="pin-pic" src={f.picture} alt="" draggable={false} />
          : f?.text ? <span class="pin-text" data-code={code ? "" : undefined} aria-hidden="true">{f.kind === "markdown" ? <Markdown src={f.text} breaks /> : f.text}</span>
          : <span class="pin-blank" aria-hidden="true"><Icon name="file" size={28} /><span class="muted">{now?.s === "away" ? "Couldn't look at it just now" : say ?? "Looking…"}</span></span>}
      </button>
      <From store={store} pin={pin}>{say && (f?.picture || f?.text) ? say : undefined}</From>
    </div>
  );
}

function PageTile({ inst, pin, store }: { inst: Instance; pin: PagePin; store: Store }) {
  const title = pinTitle(pin), site = siteOf(pin.url);
  return (
    <div class="wv pin-page">
      <button type="button" class="pin-open" title={pin.url} aria-label={`Open ${title}, ${site}`} onClick={() => void openLink(store, { id: inst.id, title, url: pin.url })}>
        {/* The card's own header already carries the title: here it is the address and what the page says. */}
        <span class="pin-site"><Icon name="globe" size={13} /><span>{site}</span></span>
        <span class="pin-name" aria-hidden="true">{title}</span>
        {pin.excerpt ? <span class="pin-ex">{pin.excerpt}</span> : <span class="pin-ex muted">Open the page</span>}
      </button>
      <From store={store} pin={pin}>{pin.at ? `Pinned ${day(pin.at, store.minute.value)}` : undefined}</From>
    </div>
  );
}
