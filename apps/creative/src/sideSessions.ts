// The sessions of this workspace in Mini's sidebar (docs/design/open-apps.md): one row each, so going from one session to another is a
// press there. The rows are the list's own, read only; nothing is written to a session. With two Creative panes the sidebar marks the
// session of the one that changed last.
import { useEffect, useRef } from "preact/hooks";
import { mini, type SidebarEntry } from "@mini/sdk";
import { KIND_LABEL, type Listed, type Opening, type SessionList } from "./model";

/** Rows sent: the ones on now, the ones to come, then the newest of the rest. */
export const MAX_ROWS = 40;

export function sessionRows(list: SessionList, open: string | null, me: string): SidebarEntry[] {
  const row = (r: Listed, when: string): SidebarEntry => ({
    id: r.session, kind: "item", title: r.title, subtitle: when ? `${when} · ${KIND_LABEL[r.kind]}` : KIND_LABEL[r.kind], lastActiveAt: r.at,
    ...(r.session === open ? { state: { active: true }, ...(me ? { ownerInstance: me } : {}) } : {}),
  });
  const rows = [...list.now.map((r) => row(r, "On now")), ...list.next.map((r) => row(r, "Coming up")), ...list.earlier.map((r) => row(r, ""))];
  const kept = rows.slice(0, MAX_ROWS), mine = rows.find((r) => r.id === open);
  return mine && !kept.includes(mine) ? [...kept, mine] : kept;
}

const openingOf = (r: Listed): Opening => ({ session: r.session, title: r.title, kind: r.kind, ...(r.starts !== undefined ? { starts: r.starts } : {}), ...(r.ends !== undefined ? { ends: r.ends } : {}) });

/** `list` is null until the workspace's sessions are read, so nothing is said of them before. */
export function useSideSessions(o: { list: SessionList | null; open: string | null; onOpen: (s: Opening) => void; onHome: () => void }): void {
  const latest = useRef(o);
  latest.current = o;
  const api = (() => { try { return (mini as { sidebar?: typeof mini.sidebar }).sidebar; } catch { return undefined; /* not hosted yet */ } })();
  let me = "";
  try { me = mini.view?.instance ?? ""; } catch { /* not hosted yet */ }
  const text = o.list && api ? JSON.stringify(sessionRows(o.list, o.open, me)) : null;
  useEffect(() => {
    if (text === null) return;
    const t = setTimeout(() => { void api?.set(JSON.parse(text) as SidebarEntry[]).catch(() => { /* the sidebar is a view: the next change says it again */ }); }, 200);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    if (!api) return;
    const offs = [
      api.on("activate", ({ id }) => {
        const { list, open, onOpen } = latest.current;
        const r = list && [...list.now, ...list.next, ...list.earlier].find((x) => x.session === id);
        if (!r) return { opened: false };
        if (open !== id) onOpen(openingOf(r));
        return { opened: true };
      }),
      api.on("create", () => { latest.current.onHome(); return { ok: true }; }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);
}
