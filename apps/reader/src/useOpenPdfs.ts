// Open PDFs as sidebar rows, the view's half (openPdfs.ts holds the rules, @mini/sdk/openItems the rows themselves): says what this
// view shows, and answers a press, a close and the plus. Pressing a row never takes the place of the PDF shown here: Mini opens
// it in a Reader view of its own, at the page it was left at.
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniSidebar } from "@mini/sdk";
import { openItems, type OpenItems } from "@mini/sdk/openItems";
import type { SidebarEntry } from "@mini/types";
import { explain } from "./api";
import { isOpenRow, leftRow, NO_ROW, OPEN_PREFIX, openRow, openRowId, shownPath } from "./openPdfs";
import type { ReaderSession } from "./session";

const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };
/** The sidebar with single rows (`upsert`), or undefined where the shell has none. */
export const rowsApi = (): MiniSidebar | undefined => {
  try { const sb: Partial<MiniSidebar> | undefined = mini.sidebar; return sb?.upsert ? mini.sidebar : undefined; } catch { return undefined; }
};
export const instanceNow = (): string | undefined => { try { return mini.view?.instance || undefined; } catch { return undefined; } };

/** Takes the row of a PDF that was renamed or moved off the sidebar: the one at its new path is the PDF now. */
export async function dropLeftRow(path: string): Promise<void> {
  const sidebar = rowsApi();
  if (!sidebar) return;
  const ids = leftRow(await sidebar.list(), path);
  if (ids.length) await sidebar.remove(ids);
}

export interface OpenPdfsDeps {
  session: ReaderSession;
  /** Is this workspace PDF pinned? Undefined while the pins are being read. */
  isPinned(path: string): boolean | undefined;
  /** Read the pins again (another view may have changed them). */
  readPins(): Promise<unknown>;
  /** Close the PDF shown here, as More › Close PDF does. `false` when something would be lost: it stays. */
  close(): boolean;
  /** A problem with a press, shown where the Reader shows its notices. */
  problem(text: string): void;
}

export function useOpenPdfs(d: OpenPdfsDeps): void {
  const deps = useRef(d); deps.current = d;
  const sync = useRef<() => void>();
  const workspace = workspaceNow();
  useEffect(() => {
    const sidebar = rowsApi();
    if (!sidebar) return;
    const { session } = deps.current, me = instanceNow();
    const here = () => session.inThisWorkspace();
    // The rows are this workspace's: what is still on its way when the person goes to another one is not published there.
    const only = <A extends unknown[], T>(fn: (...a: A) => Promise<T>) => async (...a: A): Promise<T> => {
      if (workspaceNow() !== workspace) throw new Error("The workspace changed.");
      return fn(...a);
    };
    const list = only(() => sidebar.list()), upsert = only((rows: SidebarEntry[]) => sidebar.upsert(rows)), remove = only((ids: string[]) => sidebar.remove(ids));
    let items: OpenItems | undefined;
    let told = "", forgot = -1;
    /** Another view gave the pin of the PDF shown here up, or pinned it: read the pins, so its row is known again. */
    const catchUp = async () => { await deps.current.readPins(); say(); };
    const say = () => {
      if (!items) return;
      const s = session.state;
      if (s.status === "loading" && !s.path && !s.name) return; // a document being put away: what comes next says it
      // Its file is not there any more: neither is its row.
      if (session.fileMissing() && forgot !== s.generation) { forgot = s.generation; items.forget(s.path); }
      const before = items.shown();
      const next = openRow(s, here(), s.path ? deps.current.isPinned(s.path) : undefined, before);
      // Closed, or now shown by its pin's row: the open row goes. Another PDF in its place: the first one's row stays.
      const instead = before === NO_ROW.key || s.status === "idle" || (next === NO_ROW && before === s.path && here());
      const words = JSON.stringify(next);
      if ((next?.key ?? null) === before && words === told) return;
      told = words;
      items.show(next, { instead });
    };
    items = openItems({
      instance: me,
      sidebar: {
        list, upsert, remove,
        on: (command, fn) => sidebar.on(command, async (args) => {
          const path = shownPath(session.state, here());
          if (path && args?.id === openRowId(path) && items?.shown() !== path) await catchUp();
          return fn(args);
        }),
      },
    }, {
      prefix: OPEN_PREFIX,
      open: async (path) => {
        try { await session.openPath(path); } catch (e) { deps.current.problem(explain(e)); return false; }
        return !session.fileMissing();
      },
      params: (path) => ({ path }),
      close: () => deps.current.close(),
      // Nothing is open here: the start screen is where a PDF is chosen. One that would not open leaves it.
      create: () => { if (session.state.status === "error") session.close(); },
      createParams: {},
    });
    sync.current = say;
    say();
    // Rows this view held when the person last left this workspace, for PDFs it no longer shows.
    void list().then((rows) => {
      const path = shownPath(session.state, here());
      const left = rows.filter((r) => isOpenRow(r.id) && me && r.ownerInstance === me && r.id !== openRowId(path));
      return left.length ? upsert(left.map((r) => ({ ...r, state: {}, ownerInstance: "" }))) : undefined;
    }).catch(() => { /* the sidebar is a view */ });
    const offs = [
      session.subscribe(say),
      mini.on("lifecycle", ({ state }) => {
        if (state !== "active") return;
        const path = shownPath(session.state, here());
        void (path ? list() : Promise.resolve([])).then((rows) => {
          if (path && rows.some((r) => r.id === path) !== deps.current.isPinned(path)) return catchUp();
        }).catch(() => { /* said as it was known */ }).then(() => items?.again());
      }),
    ];
    return () => { sync.current = undefined; for (const off of offs) off(); items?.stop(); };
  }, [workspace]);
  // The pins are read and changed apart from the session.
  useEffect(() => { sync.current?.(); });
}
