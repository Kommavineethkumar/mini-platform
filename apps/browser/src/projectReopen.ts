// "Open its pages" of a project (Labs: Projects; docs/design/projects.md): closed pages come back in one step as they were, each with its
// tab id, profile, group, name, pin, mute, place in the list and place on the page. Only the one in front loads; the others wait as a
// restored tab does. The shell asks with `sidebar.action pages:open` (sidebar.ts), the new tab page calls it here. The rules are in
// core/projectTabs.ts, what is kept in projectTabs.ts.
//
// A page the Browser has no record of opens by its address in the personal profile. One whose project profile is gone waits and says why
// (profileState.ts), so no page ever opens in another profile than its own.
import type { ClosedTab } from "./core/closed";
import { CLOSED_CAP } from "./core/closed";
import { openedWords, planPages, type PagesAsk } from "./core/projectTabs";
import type { TabAction } from "./core/tabs";
import { findTab } from "./core/tabs";
import { createLinkNotice } from "./linkNotice";
import { mini } from "./mini";
import { closePage, hidePageNow, restoreScrollOnLoad } from "./pages";
import { forgetProjectTabs, keptProjectTabs } from "./projectTabs";
import { dispatch, refreshTabs, tabs, uid } from "./state";
import { activate, batchCloseActions, changeRing, closeAfter, closing, keepForProjects, oldPagesGone, readRing } from "./tabActions";

/** The toast's button. Not "Undo", which the page-place toast listens for (pagePlaceRun.ts). */
export const PUT_AWAY = "Close them again";

interface Opened {
  workspace: string | undefined;
  /** When, which with the id names exactly the tabs this step opened. */
  at: number;
  ids: string[];
  /** The tab that was in front before. */
  front: string | null;
  /** Groups that were made again for them. */
  groups: string[];
  /** When each one that was in recently closed tabs had closed, so it goes back there. */
  ring: Map<string, number>;
}

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
let notice: ReturnType<typeof createLinkNotice> | undefined;

/**
 * Open these pages, one ask after another, so a second press finds them open. Answers the tab of each page by the id asked for, and how
 * many were opened now. Refuses in another workspace than the one that was asked in: these pages are that one's. `keptOnly` leaves alone
 * a page there is no record of. `left`: how many more the project has.
 */
export function openPages(ask: PagesAsk, o: { keptOnly?: boolean; left?: number } = {}): Promise<{ tabs: Record<string, string>; opened: number }> {
  return serial(async () => {
    const workspace = mini.context?.workspace;
    const here = () => { if (ask.workspace !== mini.context?.workspace) throw new Error("The workspace changed, so its pages were not opened."); };
    here();
    // Put away a moment ago: what was kept of them is on its way.
    await oldPagesGone(ask.pages.map((p) => p.id));
    await refreshTabs();
    const [kept, ring] = await Promise.all([keptProjectTabs().catch(() => []), readRing()]);
    here();
    const plan = planPages(ask, tabs.peek(), kept, ring);
    const open = o.keptOnly ? plan.open.filter((x) => x.rec) : plan.open;
    const was = tabs.peek(), now = Date.now();
    const acts: TabAction[] = [], groups: string[] = [];
    const made = open.map(({ asked, rec }) => {
      // The id it had, so the project and everything opened from the tab still find it.
      const id = /^[A-Za-z0-9_-]{1,120}$/.test(asked.id) ? asked.id : uid("t");
      const g = rec?.pinned ? undefined : rec?.group;
      if (g && !groups.includes(g.id) && !was.groups.some((x) => x.id === g.id)) {
        groups.push(g.id);
        acts.push({ type: "createGroup", id: g.id, name: g.name, color: g.color, ifMissing: true, ...(g.autoNamed ? { autoNamed: true as const } : {}) });
      }
      acts.push({
        type: "open", id, url: rec?.url ?? asked.url, title: rec?.title || asked.title, group: g?.id ?? null, activate: asked.id === plan.front, now,
        ...(rec ? {
          pinned: !!rec.pinned, ...(rec.home ? { home: rec.home } : {}), ...(rec.name ? { name: rec.name } : {}), ...(rec.engine ? { engine: rec.engine } : {}),
          ...(rec.muted ? { muted: true as const } : {}), ...(rec.profile ? { profile: rec.profile } : {}), ...(rec.before ? { before: rec.before } : {}),
          ...(rec.parentId ? { parentId: rec.parentId } : {}), ...(rec.openedBy ? { openedBy: rec.openedBy } : {}),
        } : {}),
      });
      return { asked: asked.id, id, rec };
    });
    // Before the page is made, so the one in front is put back where it was too.
    for (const m of made) if (m.rec?.scroll) restoreScrollOnLoad(m.id, m.rec.scroll);
    if (acts.length) await dispatch(...acts);
    const found = Object.fromEntries(plan.there);
    // Another pane that opened the same one first has it: one tab, and that pane's to put away.
    const mine = made.filter((m) => { const t = findTab(tabs.peek().tabs, m.id); if (t) found[m.asked] = t.id; return t?.openedAt === now; });
    const front = plan.front ? found[plan.front] : undefined;
    if (front && tabs.peek().activeId !== front) await activate(front);
    const ids = new Set(mine.map((m) => m.id));
    const fromRing = new Map(ring.flatMap((r) => (r.tabId && ids.has(r.tabId) ? [[r.tabId, r.closedAt] as const] : [])));
    if (fromRing.size) await changeRing((list) => list.filter((r) => !(r.tabId && ids.has(r.tabId)))).catch(() => {});
    if (mine.some((m) => m.rec)) {
      const was = new Set(mine.map((m) => m.asked)); // a page put in without a tab has one now, under the tab's own id
      await forgetProjectTabs((r) => (ids.has(r.tabId) || was.has(r.tabId)) && r.closedAt <= now);
    }
    if (mine.length && ask.pages.length > 1) {
      const step: Opened = { workspace, at: now, ids: [...ids], front: was.activeId, groups, ring: fromRing };
      notice ??= createLinkNotice({ toast: (text, action) => mini.ui.toast(text, action), on: (fn) => mini.on("command", fn) });
      notice.say(openedWords(mine.length, o.left), { label: PUT_AWAY, run: () => { void serial(() => putAway(step)).catch(() => mini.ui.toastError("Couldn't close those pages. Try again.")); } });
    }
    return { tabs: found, opened: mine.length };
  });
}

/** Undo: close exactly the tabs that step opened, keep them as they are now, and go back to the tab that was in front. */
async function putAway(step: Opened): Promise<void> {
  if (step.workspace !== mini.context?.workspace) { mini.ui.toast("Those pages are in another workspace, so they were left open."); return; }
  await refreshTabs();
  const leaving = step.ids.flatMap((id) => { const t = findTab(tabs.peek().tabs, id); return t && t.openedAt === step.at ? [t] : []; });
  if (!leaving.length) return;
  const go = new Set(leaving.map((t) => t.id)), ready = Promise.all(leaving.map((t) => closing(t, true, go)));
  const gone = ready.then(async (all) => {
    const entries = all.filter((e): e is ClosedTab => !!e);
    // Kept first: a page is never closed before what brings it back is stored.
    await keepForProjects(entries);
    const front = step.front && !go.has(step.front) ? findTab(tabs.peek().tabs, step.front) : undefined;
    const back = go.has(tabs.peek().activeId ?? "") && front ? [{ type: "activate" as const, id: front.id, now: Date.now() }] : [];
    for (const t of leaving) hidePageNow(t.id);
    await dispatch(...batchCloseActions(leaving), ...back);
    const empty = step.groups.filter((id) => !tabs.peek().tabs.some((t) => t.group === id));
    if (empty.length) await dispatch(...empty.map((id) => ({ type: "removeGroup" as const, id })));
    const again = [...step.ring].flatMap(([id, closedAt]) => { const e = entries.find((x) => x.tabId === id); return e ? [{ ...e, closedAt }] : []; });
    if (again.length) await changeRing((list) => [...again, ...list].sort((a, b) => b.closedAt - a.closedAt).slice(0, CLOSED_CAP)).catch(() => {});
  });
  await Promise.all(leaving.map((t) => closeAfter(t.id, gone, () => closePage(t.id))));
}
