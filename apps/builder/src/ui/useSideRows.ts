// Your apps in Mini's sidebar, live (core/sideRows.ts): this view keeps its own row current and answers a press on any of them.
import { useEffect, useRef, useState } from "preact/hooks";
import type { MiniSidebar } from "@mini/sdk";
import { BEAT_MS, NAME, PIN, UNPIN, projectOfRow, rowChanges, type ThisView } from "../core/sideRows";
import type { AppMark } from "../core/appIcon";
import type { Store } from "../core/persist";

export interface SideHost {
  api: Pick<MiniSidebar, "list" | "upsert" | "remove" | "on">;
  /** This view's own id in Mini. */
  me: string;
  /** On screen now. */
  shown: () => boolean;
}

/** The answer Mini takes as "open it in another view of Builder": this one is building. */
export interface Another { another: Record<string, unknown> }

export interface SideRows {
  /** The app open here and its name; no project on Start. */
  project?: string;
  name: string;
  /** The open app's icon, once there is an app. */
  mark?: AppMark;
  building: boolean;
  asks: boolean;
  /** Changes when the kept apps may have: the list as Start last read it. */
  apps: unknown;
  /** Start's pins as last read; a new list says they may have changed. What counts is what is kept (`readPins`). */
  pins?: readonly string[];
  readPins?: () => Promise<readonly string[]>;
  onPin?: (project: string, on: boolean) => void;
  /** Ask for the app's name and icon, in the view the person then sees. */
  onName?: (project: string) => void;
  /** Show an app here. */
  open: (project: string) => void;
  /** Show Start here. */
  start: () => void;
}

/**
 * While a build runs, another app or a new one opens in a view of its own, so the build goes on. Returns what to call when this view
 * comes back on screen: what ended meanwhile is no longer news.
 */
export function useSideRows(side: SideHost | undefined, store: Store, s: SideRows): () => void {
  const [news, setNews] = useState(false);
  const latest = useRef(s);
  latest.current = s;
  // A build that ends out of sight marks its row until the person looks.
  const was = useRef({ building: s.building, project: s.project });
  useEffect(() => {
    if (was.current.building && !s.building && was.current.project === s.project && side && !side.shown()) setNews(true);
    if (was.current.project !== s.project) setNews(false);
    was.current = { building: s.building, project: s.project };
  }, [s.building, s.project]);

  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const gone = useRef(false);
  const publish = () => {
    if (!side) return;
    turn.current = turn.current.then(async () => {
      if (gone.current) return;
      const n = latest.current;
      const view: ThisView = { me: side.me, building: n.building, asks: n.asks, news, ...(n.project ? { project: n.project, name: n.name, ...(n.mark ? { mark: n.mark } : {}) } : {}) };
      const { upsert, remove } = rowChanges(await side.api.list(), await store.projects(), view, Date.now(), (await n.readPins?.()) ?? []);
      if (remove.length) await side.api.remove(remove);
      if (upsert.length) await side.api.upsert(upsert);
    }).catch(() => { /* the sidebar is a view: the next change says it all again */ });
  };
  useEffect(() => {
    // A name being typed, and a first build that makes and names its app at once, settle first.
    const t = setTimeout(publish, 250);
    const beat = s.building ? setInterval(publish, BEAT_MS) : undefined;
    return () => { clearTimeout(t); clearInterval(beat); };
  }, [side, s.project, s.name, s.mark?.glyph, s.mark?.colour, s.building, s.asks, s.apps, s.pins, news]);
  useEffect(() => () => { gone.current = true; }, []);

  useEffect(() => {
    if (!side) return;
    const elsewhere = (params: Record<string, unknown>): Another => ({ another: params });
    const offs = [
      side.api.on("activate", ({ id }) => {
        const project = projectOfRow(id), n = latest.current;
        if (!project) return undefined;
        if (project === n.project) return { ok: true };
        if (n.building) return elsewhere({ project });
        n.open(project);
        return { ok: true };
      }),
      side.api.on("action", ({ id, action }) => {
        const project = projectOfRow(id), n = latest.current;
        if (!project) return undefined;
        if (action === PIN || action === UNPIN) { n.onPin?.(project, action === PIN); return { done: true }; }
        if (action === NAME) { n.onName?.(project); return { done: true }; }
        return undefined;
      }),
      side.api.on("create", () => {
        if (latest.current.building) return elsewhere({ start: true });
        latest.current.start();
        return { ok: true };
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [side]);

  return () => setNews(false);
}
