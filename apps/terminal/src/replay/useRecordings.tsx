// Recordings in the app: which sessions are being recorded now, the mark on each, what was recorded, and the windows that list and play
// it. A recording is only in memory until the person keeps it here (kept.ts) or saves it as a file.
import { type ComponentChildren, render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import type { LiveSession } from "../live";
import type { OsKind, TermSettings } from "../settings";
import { dropKept, keep, LIST_KEY, listKept, type Meta, readKept, renameKept } from "./kept";
import { RecordingMark } from "./Mark";
import { Recorder, type Why } from "./record";
import { drawScreen } from "./snapshot";
import { fileName, STOPPED } from "./words";
import "./mark.css";

/** Recordings that are in memory only, and all of them together. */
export const HERE_MAX = 10;
const HERE_SIZE = 20_000_000;

export interface Item extends Meta { /** In this app's storage. */ kept: boolean; /** Made elsewhere. */ foreign: boolean }
interface Here { meta: Meta; text: string; foreign: boolean }
export type View = { kind: "list"; /** The recording it comes back from. */ from?: string } | { kind: "making" } | { kind: "play"; id: string; note?: string };
export interface RecordingsApp {
  items: readonly Item[];
  state: "loading" | "ready" | "unavailable";
  gone: { name: string } | null;
  settings: TermSettings; os: OsKind; dark: boolean;
  /** Something in front can be recorded. */
  canRecord: boolean;
  start(): void;
  show(v: View): void;
  close(): void;
  /** Its file, or why there is none. */
  read(id: string): Promise<string>;
  open(file: File): Promise<string | null>;
  save(id: string): Promise<void>;
  keep(id: string): Promise<boolean>;
  rename(id: string, name: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  undo(): Promise<string | null>;
  reload(): void;
}
export interface RecordingsDeps {
  settings: () => TermSettings; os: OsKind; dark: () => boolean;
  live: (id: string) => LiveSession | undefined;
  active: () => string | null;
  titleOf: (id: string) => string;
  focus: () => void;
  save: (file: string, text: string) => void;
}
export interface Recordings {
  /** The two rows of the More menu. */
  rowStart(done: () => void): ComponentChildren;
  rowOpen(done: () => void): ComponentChildren;
  /** Is one of these sessions being recorded? */
  on(ids: readonly string[]): boolean;
  ui: ComponentChildren;
}
type Dialogs = typeof import("./RecordingsDialogs").RecordingsDialogs;
const words = (e: unknown) => (e instanceof Error && e.message ? e.message : "Mini could not save this. Try again.");

export function useRecordings(deps: RecordingsDeps): Recordings {
  const now = useRef(deps);
  now.current = deps;
  const [, setTick] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [Ui, setUi] = useState<{ it: Dialogs } | null>(null);
  const [state, setState] = useState<RecordingsApp["state"]>("loading");
  const [stored, setStored] = useState<Meta[]>([]);
  const [gone, setGone] = useState<{ item: Item; text: string } | null>(null);
  const viewNow = useRef(view);
  viewNow.current = view;

  const self = useMemo(() => {
    const running = new Map<string, { rec: Recorder; box: HTMLElement; session: LiveSession; timer: ReturnType<typeof setInterval> }>();
    let here: Here[] = [], alive = true, line: Promise<unknown> = Promise.resolve();
    const show = () => { if (alive) setTick((n) => n + 1); };
    /** One change at a time, each on what is stored when its turn comes. */
    const change = (job: () => Promise<Meta[]>): Promise<boolean> => {
      const go = line.then(job).then((list) => { if (alive) { setStored(list); setState("ready"); } return true; }, (e: unknown) => { if (alive) mini.ui.toastError(words(e)); return false; });
      line = go;
      return go;
    };
    const load = () => { void line.then(() => listKept(mini.kv)).then((list) => { if (alive) { setStored(list); setState("ready"); } }, () => { if (alive) setState("unavailable"); }); };
    const add = (h: Here) => {
      here = [h, ...here.filter((x) => x.meta.id !== h.meta.id)];
      let size = 0;
      const fits = here.filter((x, i) => { size += x.text.length; return i === 0 || (i < HERE_MAX && size <= HERE_SIZE); });
      if (fits.length < here.length) mini.ui.toast(`The oldest recording made way for this one: Terminal holds ${HERE_MAX} that are not saved`);
      here = fits;
      show();
    };
    const draw = (id: string) => {
      const r = running.get(id);
      if (r) render(<RecordingMark seconds={Math.floor(r.rec.ms / 1000)} onStop={() => { finish(id, "stopped"); }} />, r.box);
    };
    const finish = (id: string, why: Why) => {
      const r = running.get(id);
      if (!r) return;
      running.delete(id);
      clearInterval(r.timer);
      r.session.tap = null;
      const held = r.box.contains(document.activeElement);
      render(null, r.box);
      r.box.remove();
      if (held && why === "ended") r.session.focus?.();
      if (!alive) return;
      const raw = r.rec.stop(why), title = now.current.titleOf(id), theme = r.session.themeId ?? "";
      // Stopped by hand, it opens at once, to be looked through. Else it waits in the list, and nothing takes the keyboard.
      const asked = why === "stopped";
      if (asked) open({ kind: "making" });
      show();
      void import("./make").then((m) => m.makeRecording(raw, title, theme)).then(
        ({ meta, text }) => {
          if (!alive) return;
          add({ meta, text, foreign: false });
          if (!asked) mini.ui.toast(`${STOPPED[why]} It is in More, under Recordings.`);
          else if (viewNow.current?.kind === "making") setView({ kind: "play", id: meta.id });
        },
        () => { if (!alive) return; if (viewNow.current?.kind === "making") close(); mini.ui.toastError("This recording could not be made ready, so it was let go."); },
      );
    };
    const start = (id: string | null) => {
      const s = id ? now.current.live(id) : undefined;
      if (!id || !s?.el || s.ended || running.has(id)) return;
      const { term } = s;
      const rec = new Recorder(term.cols, term.rows, () => performance.now(), (why) => finish(id, why));
      const box = document.createElement("div");
      box.className = "rec-box";
      // A press on it is not the start of a selection in the terminal below.
      for (const e of ["mousedown", "click", "contextmenu"]) box.addEventListener(e, (ev) => { ev.stopPropagation(); });
      s.el.appendChild(box);
      running.set(id, { rec, box, session: s, timer: setInterval(() => { if (!rec.check()) draw(id); }, 1000) });
      s.tap = { output: (b) => rec.output(b), wipe: () => rec.wipe(), resized: (c, r) => rec.resize(c, r), over: (why) => finish(id, why) };
      // The screen as it is once everything received so far has been drawn; what comes after that is recorded as it comes.
      term.write("", () => { if (running.get(id)?.rec === rec) rec.first(drawScreen(term)); });
      draw(id);
      show();
      now.current.focus();
    };
    const open = (v: View) => {
      setView(v);
      load();
      void import("./RecordingsDialogs").then((m) => { if (alive) setUi({ it: m.RecordingsDialogs }); }, () => { if (!alive) return; setView(null); mini.ui.toastError("Recordings could not open. Try again."); });
    };
    const close = () => { setView(null); setGone(null); requestAnimationFrame(() => now.current.focus()); };
    const text = async (id: string): Promise<string> => {
      const t = here.find((h) => h.meta.id === id)?.text ?? (await readKept(mini.kv, id));
      if (t === null) throw new Error("This recording is no longer there.");
      return t;
    };
    return {
      running, start, finish, open, close, show, load, change, add, text,
      get here() { return here; },
      set here(h: Here[]) { here = h; show(); },
      begin: () => { alive = true; },
      end: () => { alive = false; for (const id of [...running.keys()]) finish(id, "closed"); },
    };
  }, []);
  useEffect(() => { self.begin(); return self.end; }, [self]);
  // Another window kept or deleted one while the list is open here.
  const isOpen = view !== null;
  useEffect(() => (isOpen ? mini.on("storage.changed", (e: unknown) => { if ((e as { key?: unknown } | undefined)?.key === LIST_KEY) self.load(); }) : undefined), [isOpen, self]);

  const items: Item[] = [
    ...self.here.map((h) => ({ ...h.meta, foreign: h.foreign, kept: stored.some((m) => m.id === h.meta.id) })),
    ...stored.filter((m) => !self.here.some((h) => h.meta.id === m.id)).map((m) => ({ ...m, foreign: m.covered === null, kept: true })),
  ].sort((a, b) => b.at - a.at);
  const item = (id: string) => items.find((i) => i.id === id);
  const active = deps.active(), session = active ? deps.live(active) : undefined;
  const canRecord = !!active && !!session?.el && !session.ended && !self.running.has(active);

  const app: RecordingsApp = {
    items, state, gone: gone && { name: gone.item.name }, settings: deps.settings(), os: deps.os, dark: deps.dark(), canRecord,
    start: () => { self.close(); self.start(now.current.active()); },
    show: (v) => { setGone(null); setView(v); }, close: self.close, reload: self.load,
    read: self.text,
    open: async (file) => {
      const [{ openFile }, { FILE_MAX }] = await Promise.all([import("./make"), import("./cast")]);
      if (file.size > FILE_MAX) return "This file is too large to play here. The limit is 10 MB.";
      const body = await file.text().catch(() => null);
      if (body === null) return "This file could not be opened.";
      const r = openFile(body, file.name);
      if (!r.ok) return r.error;
      self.add({ meta: r.meta, text: r.text, foreign: true });
      setGone(null);
      setView({ kind: "play", id: r.meta.id, ...(r.missed ? { note: `${r.missed === 1 ? "1 line" : `${r.missed.toLocaleString()} lines`} of this file could not be read and ${r.missed === 1 ? "was" : "were"} left out.` } : {}) });
      return null;
    },
    save: async (id) => {
      const i = item(id);
      if (!i) return;
      try { const [t, { renamed }] = await Promise.all([self.text(id), import("./make")]); now.current.save(fileName(i.name, i.at), renamed(t, i.name)); }
      catch (e) { mini.ui.toastError(words(e)); }
    },
    keep: async (id) => {
      const i = item(id);
      if (!i) return false;
      const { kept: _k, foreign: _f, ...meta } = i;
      return self.change(async () => keep(mini.kv, meta, await self.text(id)));
    },
    rename: async (id, name) => {
      const i = item(id);
      if (!i || !name) return false;
      if (i.kept && !(await self.change(() => renameKept(mini.kv, id, name)))) return false;
      self.here = self.here.map((h) => (h.meta.id === id ? { ...h, meta: { ...h.meta, name } } : h));
      return true;
    },
    remove: async (id) => {
      const i = item(id);
      if (!i) return false;
      let t: string;
      // Without its text there would be no way back: then only the row goes.
      try { t = await self.text(id); } catch { t = ""; }
      if (i.kept && !(await self.change(() => dropKept(mini.kv, id)))) return false;
      self.here = self.here.filter((h) => h.meta.id !== id);
      setGone({ item: i, text: t });
      return true;
    },
    undo: async () => {
      if (!gone?.text) { setGone(null); return null; }
      const { kept: was, foreign, ...meta } = gone.item;
      self.add({ meta, text: gone.text, foreign });
      if (was) await self.change(() => keep(mini.kv, meta, gone.text));
      setGone(null);
      return meta.id;
    },
  };

  return {
    rowStart: (done) => {
      if (!active || !session?.el || session.ended) return null;
      return self.running.has(active)
        ? <MenuItem icon="stop" onClick={() => { done(); self.finish(active, "stopped"); }}>Stop recording</MenuItem>
        : <MenuItem icon="present" onClick={() => { done(); self.start(active); }}>Record this session</MenuItem>;
    },
    rowOpen: (done) => <MenuItem icon="play" onClick={() => { done(); self.open({ kind: "list" }); }}>Recordings…</MenuItem>,
    on: (ids) => ids.some((id) => self.running.has(id)),
    ui: view && Ui ? <Ui.it app={app} view={view} /> : null,
  };
}
