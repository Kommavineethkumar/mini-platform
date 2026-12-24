// Plays the film on the board (film.ts): one scene after another, the view moving to each, the rest of the board stepping back. It
// starts by itself the first time a task's film is seen, goes on as the Agent writes more, and gives way at once when the person takes
// the board. What the person types goes to the Agent that is working on it, and the answer is said here.
import type { Scene } from "@mini/boardkit";
import { reducedMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BoardDock, DockHidden, type Saying } from "./BoardDock";
import { cardMeasureFor } from "./cards";
import { chatOf, isChatBoard } from "./chatBoard";
import { FilmArticle } from "./FilmArticle";
import { aim, heard, line, readMs, resume, sceneMs, shapesOf, stageFor, toBoard, type Heard, type LiveFilm, type Telling } from "./film";
import { pictures, type Picture } from "./filmPicture";
import { boundsOfAll } from "./fit";
import type { FocusLook } from "./focus";
import type { Rect, ShapeId } from "./model";
import { easeInOutCubic } from "./motion";
import type { Palette } from "./render";
import type { Viewport } from "./tools";
import type { EaseHow } from "./useViewport";

export const STEER = "agent.run.steer.v1", ASK = "agent.ask.v1";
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
}
export interface FilmView { /** On the stage, over the board. */ node: ComponentChildren; on: boolean }

interface Memory { simple: boolean; deep: boolean; hidden: boolean; seen: Record<string, string> }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const readMemory = (v: unknown): Memory => ({
  simple: isObj(v) && v.simple === true, deep: isObj(v) && v.deep === true, hidden: isObj(v) && v.hidden === true,
  seen: isObj(v) && isObj(v.seen) ? Object.fromEntries(Object.entries(v.seen).filter((e): e is [string, string] => typeof e[1] === "string").slice(-SEEN_MAX)) : {},
});

/** Said instead of the scene: an answer, or that one is on its way. */
interface Aside { key: string; text: string; kind: "say" | "busy"; show?: string[]; source?: Scene["source"]; /** The film was playing, and goes on after this. */ then: boolean }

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
  const [asked, setAsked] = useState<{ last: string | undefined; run: boolean } | null>(null);
  const [dock, setDock] = useState(150);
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
  const hidden = memory?.hidden ?? false;

  // ---- a film arrives, or the Agent changes it
  const before = useRef<{ task: string; scenes: Scene[] } | null>(null);
  const ready = memory !== null;
  useEffect(() => {
    if (!film || !ready) { if (!film) before.current = null; return; }
    const was = before.current;
    before.current = { task: film.task, scenes: film.scenes };
    if (was?.task !== film.task) {
      const seen = memory?.seen[film.task], start = seen === undefined ? 0 : Math.max(0, film.scenes.findIndex((s) => s.id === seen));
      const begins = seen === undefined && !hidden && !reducedMotion();
      setAt(start); setEnded(seen !== undefined && start >= film.scenes.length - 1); setPlaying(begins); setFollow(begins); setAside(null); setAsked(null); setReading(false);
      return;
    }
    if (was.scenes === film.scenes) return;
    const to = resume(was.scenes, at, film.scenes), more = ended && to < film.scenes.length - 1;
    setAt(more ? to + 1 : to);
    // It had come to its end and there is more now: it goes on.
    if (more) { setEnded(false); if (!hidden && !reducedMotion()) { setPlaying(true); setFollow(true); } }
  }, [film?.task, film?.scenes, ready]);
  const scene = film?.scenes[Math.min(at, film.scenes.length - 1)] ?? null;
  useEffect(() => {
    if (!task || !scene || !ready || !(playing || ended)) return;
    if (memory?.seen[task] !== scene.id) remember((m) => { const { [task]: _was, ...rest } = m.seen; return { ...m, seen: Object.fromEntries([...Object.entries(rest), [task, scene.id]].slice(-SEEN_MAX)) }; });
  }, [task, scene?.id, playing, ended, ready]);

  // ---- the clock: one timer for the scene that shows, holding still while the person types or looks elsewhere
  const on = !!film && !!scene && ready && !host.blocked && !hidden;
  const running = on && playing && !typing && !away && !reading && aside?.kind !== "busy";
  const text = scene ? line(scene, telling) : "";
  const turn = aside ? aside.key : `${task}:${scene?.id}:${text}`;
  const left = useRef({ turn: "", ms: 0 });
  useEffect(() => {
    if (left.current.turn !== turn) left.current = { turn, ms: aside ? readMs(aside.text) : scene ? sceneMs(scene, telling) : 0 };
    if (!running || !film || (aside && !aside.then)) return;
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
    const doc = host.stage.current?.ownerDocument;
    if (!doc || !on) return;
    const look = () => setAway(doc.hidden === true);
    look();
    doc.addEventListener("visibilitychange", look);
    return () => doc.removeEventListener("visibilitychange", look);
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
  const drawn = useRef(new Map<string, Picture[]>());
  const picturesOf = (s: Scene, stands: boolean): Picture[] => {
    const palette = live.current.palette();
    if (!palette || !(s.closeup || s.diagram || s.code)) return [];
    const key = JSON.stringify([s.closeup, s.diagram, s.code, stands, palette.dark, palette.font, palette.ink]);
    let made = drawn.current.get(key);
    if (!made) {
      if (drawn.current.size > 60) drawn.current.clear();
      try { made = pictures(s, { palette, dark: palette.dark === true, measure: cardMeasureFor(palette.font), still: stands }); } catch { made = []; /* a drawing that fails leaves its words */ }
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
  useEffect(() => {
    if (goal && box) live.current.easeTo(aim(box, places.cards, live.current.zoom), { ms: TRAVEL_MS, curve: easeInOutCubic });
  }, [goal]);
  const lit = on && follow && !reading ? targets.join(" ") : "";
  useEffect(() => {
    const { look, invalidate } = live.current, was = look.current, now = performance.now();
    if (lit) { const ids = lit.split(" ") as ShapeId[]; look.current = { id: ids[0], ids, since: was && !was.leaving ? was.since : now, leaving: false }; }
    else if (was?.ids && !was.leaving) look.current = { ...was, since: now, leaving: true };
    else return;
    invalidate();
  }, [lit]);
  // The person takes the board: the film waits where it is.
  useEffect(() => {
    const el = host.canvas.current;
    if (!el || !on) return;
    const take = () => { setPlaying(false); setFollow(false); };
    el.addEventListener("pointerdown", take);
    el.addEventListener("wheel", take, { passive: true });
    return () => { el.removeEventListener("pointerdown", take); el.removeEventListener("wheel", take); };
  }, [on]);

  // ---- talking to it
  const about = useMemo(() => {
    if (!film || !host.picked) return null;
    const id = Object.keys(film.shapes).find((k) => film.shapes[k] === host.picked), title = id && host.title(host.picked);
    return id && title ? { id, title } : null;
  }, [film?.shapes, host.picked]);
  const tell = (text: string, o: Partial<Aside> = {}) => setAside({ key: `aside:${++told.current}`, text, kind: "say", then: playing || aside?.then === true, ...o });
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
  const mine = isChatBoard(host.board);
  const send = (typed: string) => {
    if (!film) return;
    const h = about ? null : heard(typed);
    if (h && act(h)) return;
    const { call, newId } = live.current, board = live.current.board, words = toBoard(typed, about, scene), alive = task, then = playing;
    const busy = (text: string) => setAside({ key: `aside:${++told.current}`, text, kind: "busy", then });
    const failed = () => tell("I couldn't reach the agent from here. Ask me in the chat instead.", { then });
    if (!call) { failed(); return; }
    host.unpick();
    const stale = () => live.current.film?.task !== alive;
    const ask = async (): Promise<void> => {
      const conversationId = chatOf(board);
      if (!conversationId) { failed(); return; }
      busy("Thinking about that");
      const out = await call(ASK, { prompt: words, conversationId });
      if (stale()) return;
      const text = isObj(out) && typeof out.text === "string" ? out.text.replace(/\s+/g, " ").trim() : "";
      // An answer it put on the board says it better than the chat's text.
      setAsked(null);
      setAside((a) => (a?.kind !== "busy" ? a : { key: `aside:${++told.current}`, text: !text ? "I've answered in the chat." : text.length > ANSWER_MAX ? `${text.slice(0, ANSWER_MAX).replace(/\s\S*$/, "")}… The rest is in the chat.` : text, kind: "say", then }));
    };
    setAsked({ last: lastSaid?.id, run: film.active });
    void (async () => {
      try {
        if (!film.active) { await ask(); return; }
        busy("I'll answer at my next step");
        const out = await call(STEER, { task: film.task, text: words, id: newId() });
        if (!stale() && !(isObj(out) && out.steered === true)) await ask();
      } catch { if (!stale()) { setAsked(null); failed(); } }
    })();
  };
  // The answer to what was asked: the Agent's next words on the board. A task that ends without any has answered in the chat.
  useEffect(() => {
    if (!asked || !film) return;
    if (lastSaid && lastSaid.id !== asked.last) { setAsked(null); setAside((a) => ({ key: `said:${lastSaid.id}`, text: lastSaid.text, kind: "say", then: a?.then ?? false, ...(lastSaid.show ? { show: lastSaid.show } : {}) })); setFollow(true); }
    else if (asked.run && !film.active) { setAsked(null); setAside((a) => (a?.kind === "busy" ? { ...a, key: `aside:${++told.current}`, text: "I've finished, and my answer is in the chat.", kind: "say" } : a)); }
  }, [asked, lastSaid?.id, film?.active]);

  if (!film || !scene || !ready || host.blocked) return { node: null, on: false };
  if (hidden) return { on: false, node: <DockHidden label="Explain this board" show={() => { remember((m) => ({ ...m, hidden: false })); setFollow(true); setPlaying(!ended); }} /> };
  const saying: Saying | null = aside ? { key: aside.key, text: aside.text, kind: aside.kind, ...(aside.source ? { source: aside.source } : {}) }
    : reading ? null : { key: turn, text, kind: "say", ...(scene.source ? { source: scene.source } : {}) };
  const offer = about ? null : scene.more && !telling.deep ? { label: "Go deeper", run: () => void act("deeper") }
    : scene.simple && !telling.simple ? { label: "Simpler", run: () => void act("simpler") }
    : scene.weighed ? { label: "What else?", run: () => void act("weighed") } : null;
  return {
    on: true,
    node: <>
      {reading && <FilmArticle film={film} telling={telling} pictures={(s) => picturesOf(s, true)} at={scene.id} foot={dock}
        watch={(id) => { const i = film.scenes.findIndex((s) => s.id === id); setReading(false); go(i, false); }} />}
      {drawing && places.figure && (
        <div key={`${scene.id}:${drawing.key}`} class="film-drawing" {...(drawing.key === "diagram" ? { "data-plain": "" } : {})} style={{ left: `${places.figure.x}px`, top: `${places.figure.y}px`, width: `${places.figure.w}px`, height: `${places.figure.h}px` }}>
          <img src={drawing.src} alt={drawing.words} />
        </div>
      )}
      <BoardDock saying={saying} about={about && { title: about.title, clear: host.unpick }} offer={offer} onTyping={setTyping} onSize={setDock}
        placeholder={about ? "Ask about it, or say what to change" : "Ask, or say what to change"}
        {...(mine ? { send } : { closed: "This board is shared. Change a card, and the agent takes it from there." })}
        hide={() => { remember((m) => ({ ...m, hidden: true })); setPlaying(false); setFollow(false); setReading(false); }}
        film={{
          scenes: film.scenes.map((s, i) => ({ id: s.id, name: s.title ?? line(s, telling).slice(0, 60), ms: sceneMs(s, telling), first: i > 0 && !!s.title })),
          at: Math.min(at, film.scenes.length - 1), playing: playing && !typing && aside?.kind !== "busy", ended, reading,
          toggle: () => { if (playing) { setPlaying(false); return; } setFollow(true); setAside(null); if (ended) { setAt(0); setEnded(false); } setPlaying(true); },
          go: (i) => { if (reading) setReading(false); go(i); },
          read: (r) => { setReading(r); if (r) setPlaying(false); else setFollow(true); },
        }} />
    </>,
  };
}
