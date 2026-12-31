// The library for Voice's own view, kept up to date while the session writes, and the recording that is going on.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { VoiceView } from "../ui/useVoice";
import { kvOf } from "./kv";
import { changeOf, EMPTY_SHELF, Library, type Shelf } from "./library";
import type { Mine, Recording } from "./model";
import { ownRecordings } from "./owner";
import { IDLE, type RecState } from "./service";

export interface Recordings extends Shelf {
  library: Library | null;
  /** Not read yet, read, or it could not be read. */
  read: "loading" | "ready" | "failed";
  again(): void;
  /** The recording that is going on, or `phase: "off"`. */
  now: RecState;
  /** Ask the session (service.ts `call`). How the recording goes now when it says so, and false when it did not answer. */
  ask(op: string, id?: string): Promise<RecState | boolean>;
  change(r: Recording, fn: (m: Mine) => Mine): Promise<boolean>;
  /** The last one deleted, while it can be had back. */
  gone: Recording | null;
  remove(r: Recording): Promise<void>;
  putBack(): Promise<void>;
}

const isState = (v: unknown): v is RecState => typeof v === "object" && v !== null && typeof (v as RecState).phase === "string" && typeof (v as RecState).ms === "number";
/** How long a deleted recording can be had back. */
export const UNDO_MS = 15_000;

export function useRecordings(v: VoiceView): Recordings {
  const [who, setWho] = useState(() => ownRecordings(mini));
  const library = useMemo(() => (who === null ? null : new Library(kvOf(mini), who)), [who]);
  const [shelf, setShelf] = useState<Shelf>(EMPTY_SHELF), [read, setRead] = useState<Recordings["read"]>("loading"), [now, setNow] = useState<RecState>(IDLE), [gone, setGone] = useState<Recording | null>(null);
  const latest = useRef(0), whole = useRef(false);
  const load = useCallback(async (changed?: ReadonlySet<string>) => {
    if (!library) return;
    // A part of a recording that is going on may arrive while the library is first being read. That reading is let go for the newer one,
    // which then has to bring every recording's words itself: with only the changed ones the others would stand there without theirs.
    const only = whole.current ? changed : undefined, mine = ++latest.current;
    if (!only) whole.current = false;
    try {
      const s = await library.read(only);
      if (mine !== latest.current) return;
      whole.current = true;
      setShelf(s); setRead("ready");
    } catch { if (mine === latest.current && !only) setRead("failed"); }
  }, [library]);

  useEffect(() => {
    setRead("loading");
    void load();
    let due: ReturnType<typeof setTimeout> | undefined, ids = new Set<string>();
    const off = mini.on("storage.changed", (e) => {
      const what = library ? changeOf(e.key, library.who) : null;
      if (what === null) return;
      if (what) ids.add(what);
      due ??= setTimeout(() => { due = undefined; const s = ids; ids = new Set(); void load(s); }, 120);
    });
    // A team's member is known a moment after the view opens.
    const known = setInterval(() => setWho(ownRecordings(mini)), 2000);
    return () => { off(); clearTimeout(due); clearInterval(known); };
  }, [load]);

  // The session says how it goes with every answer; between answers its signal does (phase and seconds), and a change of phase or of what is being written down is asked about.
  const call = v.call, up = v.status.state === "up";
  const ask = useCallback(async (op: string, id?: string) => {
    const s = await call("rec", { op, ...(id ? { id } : {}) });
    if (isState(s)) { setNow(s); return s; }
    return s !== undefined && s !== null;
  }, [call]);
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    if (!up) { setNow(IDLE); return; }
    void askRef.current("look");
    let last = "";
    const t = setInterval(() => {
      const [, , phase, writing] = v.recording?.current ?? [], sig = `${phase ?? ""} ${writing ?? ""}`;
      if (sig !== last) { last = sig; void askRef.current("state"); }
    }, 250);
    return () => clearInterval(t);
  }, [up]);

  const change = useCallback(async (r: Recording, fn: (m: Mine) => Mine) => {
    if (!library) return false;
    try {
      const m = await library.change(r.id, fn);
      setShelf((s) => ({ ...s, list: m.gone ? s.list.filter((x) => x.id !== r.id) : s.list.some((x) => x.id === r.id) ? s.list.map((x) => (x.id === r.id ? { ...x, ...m } : x)) : [...s.list, { ...r, ...m }].sort((a, b) => b.at - a.at) }));
      return true;
    } catch { mini.ui.toastError("That change could not be saved."); return false; }
  }, [library]);

  const timer = useRef<ReturnType<typeof setTimeout>>();
  const settle = () => { clearTimeout(timer.current); setGone(null); void askRef.current("purge"); };
  // Leaving is a moment too: what was deleted goes for good.
  const goneNow = useRef(gone);
  goneNow.current = gone;
  useEffect(() => () => { clearTimeout(timer.current); if (goneNow.current) void askRef.current("purge"); }, []);
  return {
    ...shelf, library, read, again: () => { setRead("loading"); void load(); }, now, ask, change, gone,
    async remove(r) {
      if (gone) settle();
      if (!(await change(r, (m) => ({ ...m, gone: Date.now() })))) return;
      setGone(r);
      timer.current = setTimeout(settle, UNDO_MS);
    },
    async putBack() {
      const r = gone;
      if (!r) return;
      clearTimeout(timer.current);
      setGone(null);
      await change(r, (m) => ({ ...m, gone: 0 }));
      void load(new Set([r.id]));
    },
  };
}
