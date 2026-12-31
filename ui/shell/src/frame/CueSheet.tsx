// Cue sheet (labs.cuesheet; state/cueSheet.ts, state/cueSheetStore.ts), on screen.
//
// A small group at the foot of the sidebar while you are in a Room: Previous cue, the live cue ("Cue 2 of 4: Vote on
// names"), Next cue. Pressing the middle opens the sheet beside it: the cues, Next and Previous, the scrub, and for the cue
// in view its title, its brief for the Agent, the desk it sets (a miniature), its card, sticky or note, and its minutes.
// The sheet holds occlusion while it is open (native pages step aside for it), so it closes on a press outside it and on
// Escape; the group in the sidebar stays and runs the meeting without covering anything. The sheet's own key (⌘⇧G, or
// Ctrl+Shift+G) opens it and then steps to the next cue; "Look ahead" scrubs over the cues to show which panes each would
// open, keep and park before you go to it, without moving the desk.
//
// Nothing here acts on its own: every change is a press, and the Agent is only handed a brief as a draft or, on "Draft
// minutes with the Agent", asked in read mode for lines that wait here to be kept, edited or dropped.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Portal, useExit, useKeepFocus, useOverlayHold } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { searchWorkspace, type CrossHit } from "../state/crossSearch";
import { KIND_NAME, MAX_BRIEF, MAX_LINE, MAX_TITLE, nextIndex, objectOfHit, prevIndex, previewWords, replayAt, sameObject, type Cue, type CueObject, type Minute, type PaneFate, type Sheet } from "../state/cueSheet";
import {
  addCueFromDesk, addCueObject, backToLive, closeCueSheet, cueAhead, cueDraftNote, cueDrafting, cueOpen, cueRoom, cueScrub, cueSelected, cueSheet, cueShown,
  draftWithAgent, dropDraftById, dropMinuteById, editDraftById, editMinuteText, goToCue, handBrief, keepDraftById, linkMinute, lookAhead, moveCueBy, nextCue, openSource,
  prevCue, previewCue, putDeskBack, removeCueObject, removeCueWithUndo, renameCue, scrubTo, setCueBrief, setCueDesk, startCueSheet, writeMinute,
} from "../state/cueSheetStore";
import { activeBindings, keyFor, shortcutOs } from "../state/shortcuts";
import { formatChord } from "../state/shortcutsModel";
import { CUE_GO } from "./cueSheetCommands";
import { miseApps } from "../state/mise";
import type { Room } from "../state/rooms";
import { appName } from "../state/sidebar";
import { contexts, isRuntimeWindow } from "../state/store";
import { Miniature } from "./sidebar/Miniature";
import "./sidebar/rooms.css";
import "./cueSheet.css";

const deskWords = (c: Pick<Cue, "desk">) => miseApps(c.desk, appName) || "No panes";
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** A cue's desk drawn as a room, so the miniature reads the same as the Rooms list. */
function asRoom(id: string, name: string, desk: Cue["desk"]): Room {
  return { id: `cue_${id}`, name, layout: desk, tabs: {}, members: [], focus: "c0", zoom: null, origin: "layout", pinned: false, visitedAt: 0, visits: [], createdAt: 0, updatedAt: 0 };
}

/** The words the group in the sidebar and the sheet say about where the meeting is. */
export function liveWords(s: Sheet | null): string {
  if (!s?.cues.length) return "Meeting plan";
  if (s.live === null) return `Meeting plan, ${s.cues.length === 1 ? "1 step" : `${s.cues.length} steps`}`;
  return `Step ${s.live + 1} of ${s.cues.length}: ${s.cues[s.live]?.title ?? ""}`;
}

/** The sheet's key as it is now (moved or removed in Settings › Shortcuts), for tooltips: " (⇧⌘G)", or nothing. */
function keyHint(): string {
  void activeBindings.value;
  const k = keyFor(CUE_GO);
  return k ? ` (${formatChord(k, shortcutOs)})` : "";
}

const nextLabel = (s: Sheet | null) => (!s?.cues.length ? "Next step" : s.live === null ? "Start at step 1" : nextIndex(s) === null ? "End the meeting" : "Next step");

/** The group at the foot of the sidebar. Nothing outside a Room, or with the lab off, or while locked. */
export function CueSheetChip({ rail }: { rail?: boolean }) {
  const room = cueRoom.value;
  if (!room || isRuntimeWindow) return null;
  const s = cueSheet.value;
  const replay = cueScrub.value !== null;
  const words = liveWords(s);
  const liveCue = s && s.live !== null ? s.cues[s.live] : undefined;
  const canNext = !!s && s.cues.length > 0 && !replay;
  const canPrev = !!s && prevIndex(s) !== null && !replay;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of sidebar buttons, not a form; a fieldset would bring form chrome into the sidebar
    <div class="cs-group" role="group" aria-label="Meeting plan">
      {!rail && s && s.live !== null && (
        <button type="button" class="cs-step" aria-label="Previous step" title="Previous step" disabled={!canPrev} onClick={() => { prevCue(); }}><Icon name="left" size={12} /></button>
      )}
      <button type="button" class="sb-scope cs-chip" data-cuesheet-chip="" aria-haspopup="dialog" aria-expanded={cueOpen.value} aria-label={`${words}. Open the meeting plan`} title={`${words}${keyHint()}`}
        onClick={() => { if (!cueOpen.peek()) startCueSheet(); cueOpen.value = !cueOpen.peek(); }}>
        <Icon name="list" size={12} />
        {!rail && <span class="t">{s && liveCue ? `Step ${(s.live ?? 0) + 1}/${s.cues.length}` : "Meeting plan"}</span>}
        {!rail && liveCue && <span class="cs-chip-title">{liveCue.title}</span>}
      </button>
      {!rail && s && s.cues.length > 0 && (
        <button type="button" class="cs-step" aria-label={nextLabel(s)} title={nextLabel(s)} disabled={!canNext} onClick={() => { nextCue(); }}><Icon name={s.live !== null && nextIndex(s) === null ? "check" : "right"} size={12} /></button>
      )}
    </div>
  );
}

/** Where the sheet stands: beside the group in the sidebar, at the foot of the window. */
function anchorStyle(): Record<string, string> {
  const chip = typeof document === "undefined" ? null : document.querySelector("[data-cuesheet-chip]")?.getBoundingClientRect();
  if (!chip || chip.width <= 0) return { left: "12px", bottom: "12px" };
  const left = Math.min(chip.right + 8, window.innerWidth - 420);
  const bottom = Math.max(8, window.innerHeight - chip.bottom);
  // It grows up from the chip, so it may be as tall as the room above the chip's foot: taller, its name and Close went off the window.
  return { left: `${Math.max(8, left)}px`, bottom: `${bottom}px`, "--cs-max": `calc(var(--vvh) - ${bottom + 8}px)` };
}

/** The sheet, beside the group, while it is open. */
export function CueSheetMount() {
  const open = !isRuntimeWindow && cueOpen.value && !!cueRoom.value;
  useOverlayHold("cuesheet", open);
  if (!open) return null;
  return <CueSheetPanel />;
}

function CueSheetPanel() {
  const s = cueSheet.value;
  const roomName = cueRoom.value?.name ?? "";
  const wrap = useRef<HTMLDivElement>(null);
  useExit(wrap);
  // Many of its buttons take themselves away: "Show step 2", "Back to live", Edit, Drop.
  useKeepFocus(wrap);
  const opener = useRef<{ button: HTMLElement; room: Room }>();
  const [style, setStyle] = useState<Record<string, string>>(anchorStyle);
  useLayoutEffect(() => {
    const place = () => setStyle(anchorStyle());
    window.addEventListener("resize", place);
    const from = document.activeElement;
    const room = cueRoom.peek();
    if (from instanceof HTMLElement && from.matches("[data-cuesheet-chip]") && room) opener.current = { button: from, room };
    wrap.current?.querySelector<HTMLElement>("[aria-current='step'], .cs-cue button, .cs-start")?.focus();
    return () => window.removeEventListener("resize", place);
  }, []);
  // Escape closes; so does a press outside the sheet (it holds native pages aside while it is open).
  useEffect(() => {
    const close = () => { cueOpen.value = false; (document.querySelector("[data-cuesheet-chip]") as HTMLElement | null)?.focus(); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if ((e.target as Element | null)?.closest?.(".cs-edit")) return; // an edit in a row closes itself first
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && (wrap.current?.contains(t) || t.closest?.("[data-cuesheet-chip]") || t.closest?.(".cs-group"))) return;
      cueOpen.value = false;
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", down, true);
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", down, true); };
  }, []);

  const hide = (e: MouseEvent) => {
    const from = opener.current;
    const doc = wrap.current?.ownerDocument;
    cueOpen.value = false;
    if (e.detail === 0 && from && from.room === cueRoom.peek() && from.button.isConnected &&
        doc === from.button.ownerDocument && doc.hasFocus() && doc.activeElement === e.currentTarget) {
      from.button.focus({ preventScroll: true });
    }
  };
  const scrub = cueScrub.value;
  const replay = s && scrub !== null ? replayAt(s, scrub) : null;
  const ahead = s && !replay && cueAhead.value !== null && s.cues[cueAhead.value] ? cueAhead.value : null;
  const shown = cueShown.value;
  return (
    <Portal>
      <div ref={wrap} class="cs-wrap" style={style}>
        <section class="cs-panel" role="dialog" aria-label={`Meeting plan for ${roomName}`}>
          <header class="cs-head">
            <span class="cs-title">Meeting plan · {roomName}</span>
            <button type="button" class="cs-x" aria-label="Close the meeting plan" title="Close the meeting plan" onClick={hide}><Icon name="x" size={12} /></button>
          </header>
          {!s?.cues.length ? <Empty /> : (
            <>
              <CueList s={s} replayCue={replay?.stop.cue ?? null} />
              <Controls s={s} replaying={!!replay} />
              {/* Each needs something to move to: a second step reached, and a second step to look at. */}
              {(s.stops.length > 1 || scrub !== null) && <Scrub s={s} />}
              {(s.cues.length > 1 || ahead !== null) && <LookAhead s={s} />}
              {replay && scrub !== null ? <Replay s={s} k={scrub} /> : ahead !== null ? <Ahead s={s} i={ahead} /> : shown && <CueDetail s={s} c={shown} />}
            </>
          )}
        </section>
      </div>
    </Portal>
  );
}

function Empty() {
  return (
    <div class="cs-empty">
      <p>A step is an arrangement of your panes for one part of a meeting, with what it is about and a brief for the Agent. Arrange the desk for the first part, then add it.</p>
      <button type="button" class="cs-go cs-start" onClick={() => { addCueFromDesk(); }}>Add a step from this desk</button>
    </div>
  );
}

function CueList({ s, replayCue }: { s: Sheet; replayCue: string | null }) {
  const shown = cueShown.value;
  return (
    <ol class="cs-cues" aria-label="Steps">
      {s.cues.map((c, i) => {
        const live = s.live === i;
        const here = replayCue ? replayCue === c.id : live;
        return (
          <li key={c.id} class="cs-cue" data-live={live ? "" : undefined} data-shown={shown?.id === c.id ? "" : undefined}>
            <button type="button" aria-current={here ? "step" : undefined} aria-pressed={shown?.id === c.id} onClick={() => { cueSelected.value = c.id; }}>
              <b>{i + 1}. {c.title}</b>
              <small>{deskWords(c)}{c.objects.length ? ` · ${c.objects.length === 1 ? "1 source" : `${c.objects.length} sources`}` : ""}{live ? " · live" : ""}</small>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Controls({ s, replaying }: { s: Sheet; replaying: boolean }) {
  const canPrev = prevIndex(s) !== null && !replaying;
  return (
    <div class="cs-row">
      <button type="button" class="cs-quiet" disabled={!canPrev} onClick={() => { prevCue(); }}>Previous step</button>
      <button type="button" class="cs-go" disabled={replaying} onClick={() => { nextCue(); }}>{nextLabel(s)}</button>
      {s.live !== null && <button type="button" class="cs-quiet" disabled={replaying} onClick={() => { closeCueSheet(); }}>Close</button>}
      {s.live === null && s.before && <button type="button" class="cs-quiet" onClick={() => { putDeskBack(); }}>Put my desk back</button>}
      <span class="cs-grow" />
      <button type="button" class="cs-quiet" onClick={() => { addCueFromDesk(); }}>Add a step from this desk</button>
    </div>
  );
}

function Scrub({ s }: { s: Sheet }) {
  const n = s.stops.length;
  const scrub = cueScrub.value;
  const value = scrub ?? Math.max(0, n - 1);
  const stop = s.stops[value];
  const words = scrub === null ? `Live${s.live !== null ? ` on step ${s.live + 1}` : ""}.` : `Showing step “${stop?.title}” as it was at ${clock(stop?.at ?? 0)}. Your desk did not move.`;
  return (
    <div class="cs-scrub">
      <label for="cs-scrub">Go back through the steps reached</label>
      <input id="cs-scrub" type="range" min={0} max={Math.max(0, n - 1)} step={1} value={value} aria-valuetext={stop ? `${stop.title}, ${clock(stop.at)}` : "Nothing reached yet"} aria-describedby="cs-scrub-v"
        onInput={(e) => { scrubTo(Number((e.currentTarget as HTMLInputElement).value)); }} />
      <div class="cs-row">
        <span class="cs-note" id="cs-scrub-v" aria-live="polite">{words}</span>
        {scrub !== null && <button type="button" class="cs-quiet" onClick={backToLive}>Back to live</button>}
      </div>
    </div>
  );
}

/** Where the look-ahead starts: the cue Next would go to, else the live one, else the first. */
const aheadStart = (s: Sheet) => nextIndex(s) ?? s.live ?? 0;

/** Scrub over the cues to see which panes each would open, keep and park before you go to it. The desk does not move. */
function LookAhead({ s }: { s: Sheet }) {
  const n = s.cues.length;
  const k = cueAhead.value;
  const value = k ?? aheadStart(s);
  const c = s.cues[value];
  const p = k !== null ? previewCue(k) : null;
  const words = k === null || !c || !p ? "Move it to see which panes a step would open before you go to it." : `Step ${k + 1}, ${c.title}: ${previewWords(p)} Your desk did not move.`;
  return (
    <div class="cs-scrub cs-ahead">
      <label for="cs-ahead">Look ahead at the steps</label>
      <input id="cs-ahead" type="range" min={0} max={Math.max(0, n - 1)} step={1} value={value} aria-valuetext={c ? `Step ${value + 1}: ${c.title}` : "No steps"} aria-describedby="cs-ahead-v"
        onInput={(e) => { lookAhead(Number((e.currentTarget as HTMLInputElement).value)); }} />
      <div class="cs-row">
        <span class="cs-note" id="cs-ahead-v" aria-live="polite">{words}</span>
        {k === null && c && <button type="button" class="cs-quiet" onClick={() => { lookAhead(value); }}>Show step {value + 1}</button>}
        {k !== null && <button type="button" class="cs-quiet" onClick={() => { lookAhead(null); }}>Done looking</button>}
      </div>
    </div>
  );
}

const FATE_WORD: Record<PaneFate, string> = { opens: "opens", stays: "stays", missing: "not installed" };

/** A cue ahead: its desk as a miniature, and each pane it would open, keep or leave out, with what it would park. */
function Ahead({ s, i }: { s: Sheet; i: number }) {
  const c = s.cues[i];
  const p = previewCue(i);
  if (!c || !p) return null;
  const live = s.live === i;
  return (
    <div class="cs-detail" data-ahead="">
      <p class="cs-badge">Looking ahead at step {i + 1}: {c.title}{live ? " (live now)" : ""}</p>
      <div class="cs-row">
        <div class="cs-mini"><Miniature room={asRoom(`ahead_${c.id}`, c.title, c.desk)} size="small" /></div>
        <ul class="cs-panes" aria-label={`The panes step ${i + 1} would open`}>
          {p.panes.map((x) => (
            <li key={`${x.where}`} data-fate={x.fate}>
              <span class="cs-where">{x.where === "dock" ? "Dock" : `Pane ${x.where + 1}`}</span>
              <b>{x.name}</b>
              <small>{FATE_WORD[x.fate]}</small>
            </li>
          ))}
          {p.parks.map((name, j) => <li key={`park${j}`} data-fate="parks"><span class="cs-where">Now</span><b>{name}</b><small>parked</small></li>)}
        </ul>
      </div>
      <p class="cs-note">{previewWords(p)}</p>
      <div class="cs-row">
        {!live && <button type="button" class="cs-go" onClick={() => { goToCue(i); }}>Go to this step</button>}
        <button type="button" class="cs-quiet" onClick={() => { lookAhead(null); }}>Done looking</button>
      </div>
    </div>
  );
}

function SourceLine({ o, onOpen }: { o: CueObject; onOpen?: boolean }) {
  return onOpen === false ? <small>{KIND_NAME[o.kind]} · {o.label}</small> : <small>from {KIND_NAME[o.kind]} · {o.label} · open the source</small>;
}

function Replay({ s, k }: { s: Sheet; k: number }) {
  const r = replayAt(s, k);
  if (!r) return null;
  return (
    <div class="cs-detail" data-replay="">
      <p class="cs-badge">Replay{r.number ? ` of step ${r.number}` : ""}, as it was at {clock(r.stop.at)}</p>
      <div class="cs-mini"><Miniature room={asRoom(`${k}`, r.stop.title, r.stop.desk)} size="small" /></div>
      <p class="cs-note">The desk then: {deskWords(r.stop)}.</p>
      <h3 class="cs-h">The Agent, for this step</h3>
      <p class="cs-brief">{r.stop.brief ? `As briefed then: ${r.stop.brief}` : "No brief then."}</p>
      <h3 class="cs-h">Minutes</h3>
      {r.minutes.length ? (
        <ol class="cs-min">
          {r.minutes.map((m) => <li key={m.id}>{m.source ? <button type="button" class="cs-src" onClick={() => { if (m.source) openSource(m.source); }}>{m.text}<SourceLine o={m.source} /></button> : <span class="cs-text">{m.text}</span>}</li>)}
        </ol>
      ) : <p class="cs-note">No minutes were written under this step by then.</p>}
    </div>
  );
}

function CueDetail({ s, c }: { s: Sheet; c: Cue }) {
  const i = s.cues.findIndex((x) => x.id === c.id);
  const live = s.live === i;
  const [title, setTitle] = useState(c.title);
  const [brief, setBrief] = useState(c.brief);
  useEffect(() => { setTitle(c.title); setBrief(c.brief); }, [c.id, c.title, c.brief]);
  return (
    <div class="cs-detail">
      <div class="cs-row">
        <label class="cs-field cs-grow"><span>Step {i + 1}</span>
          <input value={title} maxLength={MAX_TITLE} onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)} onBlur={() => { if (title.trim() && title !== c.title) renameCue(c.id, title); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) (e.currentTarget as HTMLInputElement).blur(); }} />
        </label>
        {!live && <button type="button" class="cs-quiet" aria-label={`Go to this step: ${c.title}`} onClick={() => { goToCue(i); }}>Go to this step</button>}
      </div>
      <div class="cs-row">
        <div class="cs-mini"><Miniature room={asRoom(c.id, c.title, c.desk)} size="small" /></div>
        <div class="cs-grow">
          <p class="cs-note">Sets the desk to {deskWords(c)}.</p>
          <div class="cs-row">
            <button type="button" class="cs-quiet" aria-label={`Use the desk as it is now for ${c.title}`} onClick={() => { setCueDesk(c.id); }}>Use the desk as it is now</button>
            <button type="button" class="cs-quiet" aria-label={`Move ${c.title} up`} title="Move up" disabled={i === 0} onClick={() => moveCueBy(c.id, -1)}><Icon name="up" size={12} /></button>
            <button type="button" class="cs-quiet" aria-label={`Move ${c.title} down`} title="Move down" disabled={i === s.cues.length - 1} onClick={() => moveCueBy(c.id, 1)}><Icon name="down" size={12} /></button>
            <button type="button" class="cs-quiet" aria-label={`Remove ${c.title}`} onClick={() => { removeCueWithUndo(c.id); }}>Remove</button>
          </div>
        </div>
      </div>

      <h3 class="cs-h">The Agent, for this step</h3>
      <textarea class="cs-brief-in" aria-label={`What the Agent is told for ${c.title}`} placeholder="What the Agent should know or do for this part, for example: Tally the votes. Do not move any sticky." maxLength={MAX_BRIEF} rows={2} value={brief}
        onInput={(e) => setBrief((e.currentTarget as HTMLTextAreaElement).value)} onBlur={() => { if (brief !== c.brief) setCueBrief(c.id, brief); }} />
      <div class="cs-row">
        <button type="button" class="cs-quiet" onClick={() => { if (brief !== c.brief) setCueBrief(c.id, brief); handBrief(c.id); }}>Hand the brief to the Agent</button>
        <span class="cs-note">It lands in the Agent's message box; nothing is sent until you send it.</span>
      </div>

      <h3 class="cs-h">What it is about</h3>
      <Objects c={c} />

      <h3 class="cs-h">Minutes</h3>
      <Minutes s={s} c={c} />
    </div>
  );
}

function Objects({ c }: { c: Cue }) {
  return (
    <>
      {c.objects.length ? (
        <ul class="cs-objs">
          {c.objects.map((o) => (
            <li key={`${o.kind}:${o.ref}`}>
              <button type="button" class="cs-src" onClick={() => { openSource(o); }}>{o.label}<SourceLine o={o} onOpen={false} /></button>
              <button type="button" class="cs-quiet" aria-label={`Take ${o.label} off this step`} title="Take off this step" onClick={() => removeCueObject(c.id, o)}><Icon name="x" size={12} /></button>
            </li>
          ))}
        </ul>
      ) : <p class="cs-note">Nothing yet. A card, sticky or note open on the desk is added when you use the desk for this step, or find a card below.</p>}
      <FindCard c={c} />
    </>
  );
}

/** Find a Team board card or a note by its words (the apps' own read-only search, as the palette does) and put it on the cue. */
function FindCard({ c }: { c: Cue }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<CrossHit[]>([]);
  const [note, setNote] = useState("");
  const actions = useRef<Promise<ActionInfo[]> | null>(null);
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) { setHits([]); setNote(""); return; }
    let live = true;
    const t = setTimeout(() => {
      actions.current ??= api.actions().catch(() => []);
      void actions.current.then((list) => searchWorkspace(query, list, api.invoke, contexts.value?.active, new Set(["task", "note"]))).then((r) => {
        if (!live) return;
        const found = r.hits.filter((h) => objectOfHit(h));
        setHits(found);
        setNote(found.length ? "" : r.failed.length ? `${r.failed.join(" and ")} did not answer.` : "No card or note has those words.");
      });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  return (
    <div class="cs-find">
      <input type="search" aria-label="Find a Board card or a note to put on this step" placeholder="Find a card or note…" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
      {hits.length > 0 && (
        <ul class="cs-objs">
          {hits.map((h) => {
            const o = objectOfHit(h);
            if (!o) return null;
            const on = c.objects.some((x) => sameObject(x, o));
            return (
              <li key={h.id}>
                <span class="cs-text">{h.title}<small>{KIND_NAME[o.kind]}{h.sub ? ` · ${h.sub}` : ""}</small></span>
                <button type="button" class="cs-quiet" disabled={on} onClick={() => { addCueObject(c.id, o); announce(`${o.label} is on ${c.title}.`); }}>{on ? "On this step" : "Add"}</button>
              </li>
            );
          })}
        </ul>
      )}
      {note && <p class="cs-note">{note}</p>}
    </div>
  );
}

function SourcePick({ c, value, onChange, label }: { c: Cue; value: CueObject | null | undefined; onChange: (o: CueObject | null) => void; label: string }) {
  const idx = value ? c.objects.findIndex((o) => sameObject(o, value)) : -1;
  return (
    <select class="inp cs-pick" aria-label={label} value={String(idx)} onChange={(e) => { const k = Number((e.currentTarget as HTMLSelectElement).value); onChange(k >= 0 ? c.objects[k] ?? null : null); }}>
      <option value="-1">No source</option>
      {c.objects.map((o, k) => <option key={`${o.kind}:${o.ref}`} value={String(k)}>{o.label}</option>)}
      {value && idx < 0 && <option value="-2" disabled>{value.label}</option>}
    </select>
  );
}

function MinuteRow({ m, c, draft }: { m: Minute; c: Cue; draft?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.text);
  useEffect(() => { if (!editing) setText(m.text); }, [m.text, editing]);
  const field = useRef<HTMLInputElement>(null), edit = useRef<HTMLButtonElement>(null), was = useRef(false);
  // Edit puts the keyboard in the words, and ending the edit puts it back on Edit.
  useLayoutEffect(() => {
    if (editing) { field.current?.focus(); field.current?.select(); } else if (was.current) edit.current?.focus({ preventScroll: true });
    was.current = editing;
  }, [editing]);
  const save = () => { if (text.trim()) (draft ? editDraftById : editMinuteText)(m.id, text); setEditing(false); };
  return (
    <li data-draft={draft ? "" : undefined}>
      {editing ? (
        <div class="cs-edit cs-row">
          <input ref={field} class="cs-grow" aria-label={draft ? "Edit the drafted line" : "Edit the minute"} value={text} maxLength={MAX_LINE} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") { e.preventDefault(); setEditing(false); } }} />
          {!draft && <SourcePick c={c} value={m.source} label="Where this minute came from" onChange={(o) => linkMinute(m.id, o)} />}
          <button type="button" class="cs-quiet" onClick={save}>Save</button>
        </div>
      ) : m.source ? (
        <button type="button" class="cs-src" onClick={() => { if (m.source) openSource(m.source); }}>{m.text}<SourceLine o={m.source} /></button>
      ) : <span class="cs-text">{m.text}{draft && <small>Drafted by the Agent</small>}{!draft && m.agent && <small>Kept from the Agent's draft</small>}</span>}
      {!editing && (
        <span class="cs-acts">
          {draft && <button type="button" class="cs-quiet" onClick={() => { keepDraftById(m.id); announce("Kept. It is a minute now."); }}>Keep</button>}
          <button ref={edit} type="button" class="cs-quiet" onClick={() => setEditing(true)}>Edit</button>
          <button type="button" class="cs-quiet" onClick={() => { (draft ? dropDraftById : dropMinuteById)(m.id); announce(draft ? "Dropped the drafted line." : "Dropped the minute."); }}>Drop</button>
        </span>
      )}
    </li>
  );
}

function Minutes({ s, c }: { s: Sheet; c: Cue }) {
  const mine = s.minutes.filter((m) => m.cue === c.id);
  const drafts = s.drafts.filter((d) => d.cue === c.id);
  const [text, setText] = useState("");
  const [source, setSource] = useState<CueObject | null>(null);
  const busy = cueDrafting.value === c.id;
  const anyBusy = cueDrafting.value !== null;
  const add = () => { if (writeMinute(c.id, text, source)) { setText(""); announce("Minute added."); } };
  return (
    <>
      {mine.length > 0 ? <ol class="cs-min" aria-label={`Minutes for ${c.title}`}>{mine.map((m) => <MinuteRow key={m.id} m={m} c={c} />)}</ol> : <p class="cs-note">No minutes for this step yet.</p>}
      <div class="cs-row cs-compose">
        <input class="cs-grow" aria-label={`Write a minute for ${c.title}`} placeholder="Write a minute…" value={text} maxLength={MAX_LINE} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) add(); }} />
        {c.objects.length > 0 && <SourcePick c={c} value={source} label="Where it came from" onChange={setSource} />}
        <button type="button" class="cs-quiet" disabled={!text.trim()} onClick={add}>Add</button>
      </div>
      {drafts.length > 0 && (
        <>
          <p class="cs-note">Drafted by the Agent. Keep, edit or drop each line; none is a minute until you keep it.</p>
          <ol class="cs-min cs-drafts" aria-label="Lines the Agent drafted">{drafts.map((d) => <MinuteRow key={d.id} m={d} c={c} draft />)}</ol>
        </>
      )}
      <div class="cs-row">
        <button type="button" class="cs-quiet" disabled={anyBusy} aria-busy={busy || undefined} onClick={() => { void draftWithAgent(c.id); }}>{busy ? "The Agent is drafting…" : "Draft minutes with the Agent"}</button>
      </div>
      <p class="cs-note">{(cueDraftNote.value?.cue === c.id ? cueDraftNote.value.text : null) ?? "On your press, the Agent reads this step's title, brief and sources in read mode and changes nothing; its lines wait here for you."}</p>
    </>
  );
}
