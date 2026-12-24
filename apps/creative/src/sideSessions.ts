// The sessions of this workspace in Mini's sidebar (docs/design/open-apps.md): one row each, so going from one session to another is a
// press there. The rows are the list's own, read only; nothing is written to a session. With two Creative panes the sidebar marks the
// session of the one that changed last. A row says when its session takes place as `time`, which Mini keeps true in words while Creative
// is closed, so the row's own words are only the kind. What it came to goes along as `about` (cameTo.ts), which Mini does not draw on the
// row: its search finds the session by it, and its home page says the line.
import { useEffect, useRef } from "preact/hooks";
import { mini, type SidebarEntry } from "@mini/sdk";
import { keptCameTo, useCameTo, type CameTo } from "./cameTo";
import { KIND_LABEL, type Listed, type Opening, type SessionList } from "./model";

/** Rows sent: the ones on now, the ones to come, then the newest of the rest. */
export const MAX_ROWS = 40;

const every = (list: SessionList): Listed[] => [...list.now, ...list.next, ...list.earlier];

export function sessionRows(list: SessionList, open: string | null, me: string, came: (session: string) => CameTo | null = () => null): SidebarEntry[] {
  const row = (r: Listed): SidebarEntry => {
    const about = came(r.session);
    return {
      id: r.session, kind: "item", title: r.title, subtitle: KIND_LABEL[r.kind], lastActiveAt: r.at,
      ...(r.starts !== undefined && r.ends !== undefined ? { time: { start: r.starts, end: r.ends } } : {}),
      ...(about ? { about } : {}),
      ...(r.session === open ? { state: { active: true }, ...(me ? { ownerInstance: me } : {}) } : {}),
    };
  };
  const rows = every(list).map(row);
  const kept = rows.slice(0, MAX_ROWS), mine = rows.find((r) => r.id === open);
  return mine && !kept.includes(mine) ? [...kept, mine] : kept;
}

const openingOf = (r: Listed): Opening => ({ session: r.session, title: r.title, kind: r.kind, ...(r.starts !== undefined ? { starts: r.starts } : {}), ...(r.ends !== undefined ? { ends: r.ends } : {}) });

interface SideSessions {
  /** Null until the workspace's sessions are read, so nothing is said of them before. */
  list: SessionList | null;
  open: string | null;
  /** The workspace the list is of, once the results kept on this device are here; nothing is sent before, so no row loses its own
   *  for a moment. */
  scope?: string;
  /** What else has brought the person somewhere (a hand-off, an invite) that `open` does not show yet; null when nothing has. */
  elsewhere?: object | null;
  onOpen: (s: Opening) => void;
  onHome: () => void;
}

/** While only what sessions came to changes (people write and vote), the rows go out this often at most. */
export const ABOUT_MS = 4000;
const SOON_MS = 200;
const withoutAbout = (rows: readonly SidebarEntry[]): string => JSON.stringify(rows, (k, v: unknown) => (k === "about" ? undefined : v));

const scopeKey = (): string | undefined => { try { return mini.collab?.scope().key; } catch { return undefined; /* not hosted yet */ } };

export function useSideSessions(o: SideSessions): void {
  const latest = useRef(o);
  latest.current = o;
  const api = (() => { try { return (mini as { sidebar?: typeof mini.sidebar }).sidebar; } catch { return undefined; /* not hosted yet */ } })();
  let me = "";
  try { me = mini.view?.instance ?? ""; } catch { /* not hosted yet */ }
  useCameTo();
  const scope = o.scope;
  const text = o.list && api && scope ? JSON.stringify(sessionRows(o.list, o.open, me, (s) => keptCameTo(scope, s))) : null;
  const last = useRef({ rows: "", at: 0 });
  useEffect(() => {
    if (text === null) return;
    const rows = JSON.parse(text) as SidebarEntry[], bare = withoutAbout(rows);
    const wait = bare === last.current.rows ? Math.max(SOON_MS, last.current.at + ABOUT_MS - Date.now()) : SOON_MS;
    const t = setTimeout(() => {
      last.current = { rows: bare, at: Date.now() };
      void api?.set(rows).catch(() => { /* the sidebar is a view: the next change says it again */ });
    }, wait);
    return () => clearTimeout(t);
  }, [text]);
  // A press on a row opens Creative first, so it can come before the list is read: the session asked for waits here for it. The last
  // press wins, and going anywhere else meanwhile, or to another workspace, lets go of it.
  const asked = useRef<{ id: string; open: string | null; elsewhere: object | null; scope: string | undefined } | null>(null);
  const elsewhere = o.elsewhere ?? null;
  useEffect(() => {
    const a = asked.current;
    if (!a) return;
    if (o.open !== a.open || (elsewhere && elsewhere !== a.elsewhere) || scopeKey() !== a.scope) { asked.current = null; return; }
    if (!o.list) return;
    asked.current = null;
    const r = every(o.list).find((x) => x.session === a.id);
    if (r) o.onOpen(openingOf(r));
  }, [o.list, o.open, elsewhere]);
  useEffect(() => {
    try { return mini.collab?.onScope((s) => { if (asked.current && s.key !== asked.current.scope) asked.current = null; }); } catch { return undefined; /* not hosted yet */ }
  }, []);
  useEffect(() => {
    if (!api) return;
    const offs = [
      api.on("activate", ({ id }) => {
        const { list, open, elsewhere: at, onOpen } = latest.current;
        asked.current = null;
        if (!list) {
          if (open !== id) asked.current = { id, open, elsewhere: at ?? null, scope: scopeKey() };
          return { ok: true }; // taken; whether it opens is not known yet, so `opened` is not said
        }
        const r = every(list).find((x) => x.session === id);
        if (!r) return { opened: false };
        if (open !== id) onOpen(openingOf(r));
        return { opened: true };
      }),
      api.on("create", () => { asked.current = null; latest.current.onHome(); return { ok: true }; }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);
}
