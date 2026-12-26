// Plays the film on the board (film.ts): one scene after another, the view moving to each, the rest of the board stepping back. It
// starts by itself the first time a task's film is seen, goes on as the Agent writes more, and gives way at once when the person takes
// the board. What the person types goes to the Agent that is working on it, and the answer is said here.
import type { Scene } from "@mini/boardkit";
import { frameHidden, onFrameHidden, reducedMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BoardDock, DockHidden, type Saying } from "./BoardDock";
import { cardMeasureFor } from "./cards";
import { chatOf, isChatBoard } from "./chatBoard";
import type { FilmArticleProps } from "./FilmArticle";
import { late, lateView, useLate } from "./late";
import { aim, heard, line, readMs, resume, sceneMs, shapesOf, stageFor, toBoard, type Heard, type LiveFilm, type Telling } from "./film";
import type { Picture } from "./filmPicture";
import { boundsOfAll } from "./fit";
import type { FocusLook } from "./focus";
import type { Rect, ShapeId } from "./model";
import { easeInOutCubic } from "./motion";
import type { Palette } from "./render";
import type { Viewport } from "./tools";
import { STEER, type RunView } from "./useRun";
import type { EaseHow } from "./useViewport";

const FilmArticle = lateView("The article", () => import("./FilmArticle").then((m) => m.FilmArticle), (p: FilmArticleProps) => p.close());

/** The drawings of a scene. Without them the words tell it. */
const drawings = late(() => import("./filmPicture"));

export const ASK = "agent.ask.v1";
export { STEER };
/** What this device remembers of films: how the person likes them told, and which they have seen. */
export const FILM_KEY = "film:v1";
const SEEN_MAX = 40;
/** How long the view takes to travel to a scene. */
export const TRAVEL_MS = 1300;
const ANSWER_MAX = 420;

export interface FilmHost {
  film: LiveFilm | null;
  /** The board on screen, by name, or null for the shared one. */
  board: string | null;
  /** Presenting, looking at history, and so on: nothing is shown, and nothing moves. */
  blocked: boolean;
  stage: { current: HTMLElement | null };
  canvas: { current: HTMLCanvasElement | null };
  bounds(id: ShapeId): Rect | undefined;
  has(id: ShapeId): boolean;
  /** Where the view is. A change that did not come from here is the person's. */
  vp: Viewport;
  /** The person has something in hand: a drag, a text being written, someone they follow. The view is theirs then. */
  busy(): boolean;
  editing: boolean;
  easeTo(v: Viewport, how?: EaseHow): void;
  zoom: { min: number; max: number };
  look: { current: FocusLook | null };
  invalidate(): void;
  palette(): Palette | null;
  /** The one card that is picked, if there is one. */
  picked: ShapeId | null;
  unpick(): void;
  title(id: ShapeId): string | undefined;
  call?: (action: string, input: unknown) => Promise<unknown>;
  kv?: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> } | null;
  newId(): string;
  /** The run behind it, on a chat's own board (useRun.tsx): its controls, its face, and what it has to say about itself. */
  run?: RunView;
}
export interface FilmView { /** On the stage, over the board. */ node: ComponentChildren; on: boolean }

interface Memory { simple: boolean; deep: boolean; hidden: boolean; /** The pill has shown what it holds. */ met: boolean; seen: Record<string, string> }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const readMemory = (v: unknown): Memory => ({
  simple: isObj(v) && v.simple === true, deep: isObj(v) && v.deep === true, hidden: isObj(v) && v.hidden === true, met: isObj(v) && v.met === true,
  seen: isObj(v) && isObj(v.seen) ? Object.fromEntries(Object.entries(v.seen).filter((e): e is [string, string] => typeof e[1] === "string").slice(-SEEN_MAX)) : {},
});

/** Said instead of the scene: an answer, or that one is on its way. */
interface Aside { key: string; text: string; kind: "say" | "busy"; show?: string[]; source?: Scene["source"]; /** The film was playing, and goes on after this. */ goesOn: boolean }

export function useFilm(host: FilmHost): FilmView {
  const live = useRef(host);
  live.current = host;
  const { film } = host, task = film?.task;
  const [memory, setMemory] = useState<Memory | null>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [reading, setReading] = useState(false);
  const [follow, setFollow] = useState(false);
  const [typing, setTyping] = useState(false);
  const [away, setAway] = useState(false);
  const [aside, setAside] = useState<Aside | null>(null);
  /** A shared board shows only the face until this person asks for the film. */
  const [sharedOpen, setSharedOpen] = useState(false);
  const [dock, setDock] = useState(44);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const told = useRef(0);

  // ---- what this device remembers
  useEffect(() => {
    let gone = false;
    const kv = live.current.kv;
    void Promise.resolve(kv?.get(FILM_KEY)).catch(() => null).then((v) => { if (!gone) setMemory(readMemory(v)); });
    return () => { gone = true; };
  }, []);
  const remember = useCallback((patch: (m: Memory) => Memory) => setMemory((m) => {
    const next = patch(m ?? readMemory(null));
    void Promise.resolve(live.current.kv?.set(FILM_KEY, next)).catch(() => { /* kept for this visit only */ });
    return next;
  }), []);
  const telling: Telling = { simple: memory?.simple ?? false, deep: memory?.deep ?? false };
  const mine = isChatBoard(host.board), hidden = mine ? memory?.hidden ?? false : !sharedOpen;
  /** It starts by itself only on the person's own board, and only when their hands are free. */
  const free = () => mine && !hidden && !reducedMotion() && !live.current.busy();

  // ---- a film arrives, or the Agent changes it
  const before = useRef<{ task: string; scenes: Scene[] } | null>(null);
  /** Questions on their way to the chat, and the last of the Agent's answers that was shown. */
  const waiting = useRef(0), heardId = useRef<string>(), queued = useRef<Promise<void>>(Promise.resolve());
  const ready = memory !== null;
  useEffect(() => {
    if (!film || !ready) { if (!film) before.current = null; return; }
    const was = before.current;
    before.current = { task: film.task, scenes: film.scenes };
    if (was?.task !== film.task) {
      const seen = memory?.seen[film.task], start = seen === undefined ? 0 : Math.max(0, film.scenes.findIndex((s) => s.id === seen));
      const begins = seen === undefined && free();
      setAt(start); setEnded(seen !== undefined && start >= film.scenes.length - 1); setPlaying(begins); setFollow(begins); setReading(false);
      // A question may have started this task: it is still waiting, and what this task says is its answer.
      if (!waiting.current) { setAside(null); heardId.current = film.said.at(-1)?.id; }
      return;
    }
    if (was.scenes === film.scenes) return;
    const to = resume(was.scenes, at, film.scenes), more = ended && to < film.scenes.length - 1;
    setAt(more ? to + 1 : to);
    // It had come to its end and there is more now: it goes on.
    if (more) { setEnded(false); if (free()) { setPlaying(true); setFollow(true); } }
  }, [film?.task, film?.scenes, ready]);
  const scene = film?.scenes[Math.min(at, film.scenes.length - 1)] ?? null;
  useEffect(() => {
    if (!task || !scene || !ready || !(playing || ended)) return;
    if (memory?.seen[task] !== scene.id) remember((m) => { const { [task]: _was, ...rest } = m.seen; return { ...m, seen: Object.fromEntries([...Object.entries(rest), [task, scene.id]].slice(-SEEN_MAX)) }; });
  }, [task, scene?.id, playing, ended, ready]);

  // ---- the clock: one timer for the scene that shows, holding still while the person types or looks elsewhere
  const on = !!film && !!scene && ready && !host.blocked && !hidden;
  const running = on && playing && !typing && !away && !reading && !host.run?.asks && aside?.kind !== "busy";
  const text = scene ? line(scene, telling) : "";
  const turn = aside ? aside.key : `${task}:${scene?.id}:${text}`;
  const left = useRef({ turn: "", ms: 0 });
  useEffect(() => {
    if (left.current.turn !== turn) left.current = { turn, ms: aside ? readMs(aside.text) : scene ? sceneMs(scene, telling) : 0 };
    if (!running || !film || (aside && !aside.goesOn)) return;
    const from = performance.now(), clock = left.current;
    const t = setTimeout(() => {
      clock.turn = "";
      if (aside) { setAside(null); return; }
      if (at >= film.scenes.length - 1) { setPlaying(false); setEnded(true); return; }
      setAt(at + 1);
    }, clock.ms);
    return () => { clearTimeout(t); clock.ms = Math.max(400, clock.ms - (performance.now() - from)); };
  }, [running, turn, at, film?.scenes]);
  useEffect(() => {
    if (!on) return;
    // The shell's word for it: a pane behind another tab is not hidden to the document.
    setAway(frameHidden());
    return onFrameHidden(setAway);
  }, [on]);

  // ---- the stage, the drawing and the view
  useEffect(() => {
    const el = host.stage.current;
    if (!el || !on) return;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [on]);
  const still = reducedMotion();
  const pen = useLate(drawings, on && !!film?.scenes.some((s) => s.closeup || s.diagram || s.code)).now;
  const drawn = useRef(new Map<string, Picture[]>());
  const picturesOf = (s: Scene, stands: boolean): Picture[] => {
    const palette = live.current.palette();
    if (!pen || !palette || !(s.closeup || s.diagram || s.code)) return [];
    const key = JSON.stringify([s.closeup, s.diagram, s.code, stands, palette.dark, palette.font, palette.ink]);
    let made = drawn.current.get(key);
    if (!made) {
      if (drawn.current.size > 60) drawn.current.clear();
      try { made = pen.pictures(s, { palette, dark: palette.dark === true, measure: cardMeasureFor(palette.font), still: stands }); } catch { made = []; /* a drawing that fails leaves its words */ }
      drawn.current.set(key, made);
    }
    return made;
  };
  const shown = aside?.kind === "say" ? aside.show : scene?.show;
  const drawing = on && !reading && !aside && scene ? picturesOf(scene, still)[0] : undefined;
  const places = stageFor({ ...size, dock }, drawing ? drawing.h / drawing.w : null);
  const targets = film ? shapesOf(film, shown, host.has) : [];
  const box = film && on ? boundsOfAll({ bounds: host.bounds }, targets.length ? targets : [film.frame]) : null;
  const goal = on && follow && !reading && box && size.w && size.h ? JSON.stringify([box, places.cards].map((r) => [r.x, r.y, r.w, r.h].map(Math.round))) : "";
  /** The view this asked for last. */
  const sent = useRef<Viewport | null>(null);
  const take = () => { sent.current = null; setPlaying(false); setFollow(false); };
  useEffect(() => {
    if (!goal || !box) { sent.current = null; return; }
    if (live.current.busy()) { take(); return; }
    const to = aim(box, places.cards, live.current.zoom);
    sent.current = to;
    live.current.easeTo(to, { ms: TRAVEL_MS, curve: easeInOutCubic });
  }, [goal]);
  const lit = on && follow && !reading ? targets.join(" ") : "";
  useEffect(() => {
    const { look, invalidate } = live.current, was = look.current, now = performance.now();
    if (lit) { const ids = lit.split(" ") as ShapeId[]; look.current = { id: ids[0], ids, since: was && !was.leaving ? was.since : now, leaving: false }; }
    else if (was?.ids && !was.leaving) look.current = { ...was, since: now, leaving: true };
    else return;
    invalidate();
  }, [lit]);
  // The person takes the board: the film waits where it is. A press or a scroll on it, and any other way to move the view (keys, the zoom
  // buttons, the overview), which shows as a view this did not ask for.
  useEffect(() => {
    const el = host.canvas.current;
    if (!el || !on) return;
    el.addEventListener("pointerdown", take);
    el.addEventListener("wheel", take, { passive: true });
    return () => { el.removeEventListener("pointerdown", take); el.removeEventListener("wheel", take); };
  }, [on]);
  useEffect(() => {
    const to = sent.current, v = host.vp;
    if (to && (Math.abs(to.zoom - v.zoom) > 1e-3 || Math.abs(to.x - v.x) > 0.5 || Math.abs(to.y - v.y) > 0.5)) take();
  }, [host.vp]);
  useEffect(() => { if (host.editing) take(); }, [host.editing]);

  // ---- talking to it
  const about = useMemo(() => {
    if (!film || !host.picked) return null;
    const id = Object.keys(film.shapes).find((k) => film.shapes[k] === host.picked), title = id && host.title(host.picked);
    return id && title ? { id, title } : null;
  }, [film?.shapes, host.picked]);
  const tell = (text: string, o: Partial<Aside> = {}) => setAside({ key: `aside:${++told.current}`, text, kind: "say", goesOn: playing || aside?.goesOn === true, ...o });
  const go = (i: number, play = playing) => { if (!film) return; setAside(null); setEnded(false); setAt(Math.max(0, Math.min(i, film.scenes.length - 1))); setFollow(true); setPlaying(play); left.current.turn = ""; };
  const act = (h: Heard): boolean => {
    if (!film || !scene) return false;
    switch (h) {
      case "simpler": remember((m) => ({ ...m, simple: true, deep: false })); if (!scene.simple) return false; tell(`I'll use everyday words from here. ${scene.simple}`, { show: scene.show }); return true;
      case "deeper": remember((m) => ({ ...m, simple: false, deep: true })); if (!scene.more) return false; tell(scene.more, { show: scene.show }); return true;
      case "usual": remember((m) => ({ ...m, simple: false, deep: false })); tell("Back to the usual way."); return true;
      case "pause": setPlaying(false); return true;
      case "play": setAside(null); setFollow(true); setPlaying(true); setEnded(false); if (ended) setAt(0); return true;
      case "again": go(0, true); return true;
      case "next": go(at + 1); return true;
      case "back": go(at - 1); return true;
      case "read": setReading(true); setPlaying(false); return true;
      case "watch": setReading(false); setFollow(true); return true;
      case "weighed": if (!scene.weighed) return false; tell(scene.weighed, { show: scene.show }); return true;
      case "source": if (!scene.source) return false; tell("This part comes from", { source: scene.source, show: scene.show }); return true;
    }
  };
  const lastSaid = film?.said.at(-1);
  const send = (typed: string) => {
    if (!film) return;
    if (!about && host.run?.hear(typed)) return;
    const h = about ? null : heard(typed);
    if (h && act(h)) return;
    const { call, newId, board } = live.current, words = toBoard(typed, about, scene), goesOn = playing || aside?.goesOn === true;
    const busy = (text: string) => setAside({ key: `aside:${++told.current}`, text, kind: "busy", goesOn });
    const failed = () => tell("I couldn't reach the agent from here. Ask me in the chat instead.", { goesOn });
    if (!call) { failed(); return; }
    host.unpick();
    // An answer belongs to the board it was asked on, whatever task that board shows by then.
    const here = () => live.current.board === board && !!live.current.film;
    const ask = async (): Promise<void> => {
      const conversationId = chatOf(board);
      if (!conversationId) { failed(); return; }
      // An answer that has just come stays to be read while the next question is asked.
      if (here()) setAside((a) => (a?.kind === "say" ? a : { key: `aside:${++told.current}`, text: "Thinking about that", kind: "busy", goesOn }));
      const shownBefore = heardId.current;
      const out = await call(ASK, { prompt: words, conversationId });
      // An answer it put on the board says it better than the chat's text.
      if (!here() || heardId.current !== shownBefore) return;
      const text = isObj(out) && typeof out.text === "string" ? out.text.replace(/\s+/g, " ").trim() : "";
      tell(!text ? "I've answered in the chat." : text.length > ANSWER_MAX ? `${text.slice(0, ANSWER_MAX).replace(/\s\S*$/, "")}… The rest is in the chat.` : text, { goesOn });
    };
    /** One question at a time: a chat takes no second turn while the first is under way. */
    const queue = (): Promise<void> => {
      waiting.current++;
      const turn = queued.current.then(ask).finally(() => { waiting.current--; });
      queued.current = turn.catch(() => undefined);
      return turn;
    };
    void (async () => {
      try {
        if (!film.active) { busy("Thinking about that"); await queue(); return; }
        busy(host.run?.paused ? "I'll take it when you let me go on" : "I'll answer at my next step");
        const id = newId(), out = await call(STEER, { task: film.task, text: words, id });
        if (!(isObj(out) && out.steered === true)) await queue(); else if (about) host.run?.noted(id, about.id, typed);
      } catch { if (here()) failed(); }
    })();
  };
  // The Agent's new words on the board are the answer to what was asked. A task that ends without any has answered in the chat.
  useEffect(() => {
    if (!film) return;
    if (lastSaid && lastSaid.id !== heardId.current) {
      heardId.current = lastSaid.id;
      setAside((a) => ({ key: `said:${lastSaid.id}`, text: lastSaid.text, kind: "say", goesOn: a ? a.goesOn : playing, ...(lastSaid.show ? { show: lastSaid.show } : {}) }));
      if (!live.current.busy()) setFollow(true);
    } else if (!film.active && !waiting.current) setAside((a) => (a?.kind === "busy" ? { ...a, key: `aside:${++told.current}`, text: "I've finished, and my answer is in the chat.", kind: "say" } : a));
  }, [lastSaid?.id, film?.active]);

  // What the run says about itself (paused, stopped, a file it cannot read) comes before the film's words.
  const word = host.run?.line;
  useEffect(() => { if (word) setAside((a) => ({ key: word.key, text: word.text, kind: "say", goesOn: a ? a.goesOn : playing })); }, [word?.key]);

  if (!film || !scene || !ready || host.blocked) return { node: null, on: false };
  if (hidden) return { on: false, node: <DockHidden label="Explain this board" {...(host.run ? { mood: host.run.mood } : {})} show={() => { if (mine) remember((m) => ({ ...m, hidden: false })); else setSharedOpen(true); setFollow(true); setPlaying(!ended && !reducedMotion()); }} /> };
  const saying: Saying | null = aside ? { key: aside.key, text: aside.text, kind: aside.kind, ...(aside.source ? { source: aside.source } : {}) }
    : reading ? null : { key: turn, text, kind: "say", ...(scene.source ? { source: scene.source } : {}) };
  const offer = about ? null : scene.more && !telling.deep ? { label: "Go deeper", run: () => void act("deeper") }
    : scene.simple && !telling.simple ? { label: "Simpler", run: () => void act("simpler") }
    : scene.weighed ? { label: "What else?", run: () => void act("weighed") } : null;
  return {
    on: true,
    node: <>
      {reading && <FilmArticle film={film} telling={telling} pictures={(s) => picturesOf(s, true)} at={scene.id} foot={dock} close={() => { setReading(false); setFollow(true); host.canvas.current?.focus({ preventScroll: true }); }}
        watch={(id) => { const i = film.scenes.findIndex((s) => s.id === id); setReading(false); go(i, false); }} />}
      {drawing && places.figure && (
        <div key={`${scene.id}:${drawing.key}`} class="film-drawing" {...(drawing.key === "diagram" ? { "data-plain": "" } : {})} style={{ left: `${places.figure.x}px`, top: `${places.figure.y}px`, width: `${places.figure.w}px`, height: `${places.figure.h}px` }}>
          <img src={drawing.src} alt={drawing.words} />
        </div>
      )}
      <BoardDock saying={saying} {...(host.run ? { mood: host.run.mood, tools: host.run.tools, memory: host.run.memory, tray: host.run.tray, onFold: host.run.folded } : {})} opensOnPick {...(mine && !memory?.met ? { met: () => remember((m) => ({ ...m, met: true })) } : {})} about={about && { title: about.title, clear: host.unpick }} offer={offer} onTyping={setTyping} onSize={setDock}
        placeholder={about ? "Ask about it, or say what to change" : "Ask, or say what to change"}
        {...(mine ? { send } : { closed: "This board is shared. Change a card, and the agent takes it from there." })}
        hide={() => { if (mine) remember((m) => ({ ...m, hidden: true })); else setSharedOpen(false); setPlaying(false); setFollow(false); setReading(false); }}
        film={{
          scenes: film.scenes.map((s, i) => ({ id: s.id, name: s.title ?? line(s, telling).slice(0, 60), ms: sceneMs(s, telling), first: i > 0 && !!s.title })),
          at: Math.min(at, film.scenes.length - 1), playing, moving: running && !aside, ended, reading,
          toggle: () => { if (playing) { setPlaying(false); return; } setFollow(true); setAside(null); if (ended) { setAt(0); setEnded(false); } setPlaying(true); },
          go: (i) => { if (reading) setReading(false); go(i); },
          read: (r) => { setReading(r); if (r) setPlaying(false); else setFollow(true); },
        }} />
    </>,
  };
}
