// The data receipt's lines (pure model in state/receipt.ts). Each source reads its store through the store's own functions or
// a host call that already exists, and forgets through the store's own clear path: never a copy of the data, never a second
// way to delete it. A kind of data the shell cannot read (it lives inside an app) is still listed, as kept by that app, with a
// way to open it. Nothing here sends anything anywhere.
import { api, type RetentionView } from "../api/client";
import { AGENT_APP, BROWSER_APP, labById, labCairn, readLab } from "./labs";
import { clearBrowsingHistory } from "./historyCleared";
import { keptLayouts, forgetLayoutHistory } from "./layoutRecallStore";
import { RECALL_DAYS } from "./layoutRecall";
import { daysWord, deviceWord, forgetJournal, journal, journalPrefs } from "./journalStore";
import { cairnState, forgetAllStones } from "./cairnStore";
import { prune } from "./cairn";
import { dissolve } from "./journal";
import { TAPE_DAYS } from "./deskTape";
import { forgetTape, keptTape } from "./deskTapeStore";
import { OPENED_DAYS, clearOpened, openedList, reloadOpened } from "./openedLately";
import { loadUsage } from "./usage";
import { clearLabUse } from "./labUse";
import { forgetAllKept, keptWorkspaces } from "./keptWorkspacesStore";
import { appById } from "./store";
import { createReceiptRegistry, startOfDay, type Receipt, type ReceiptContext, type ReceiptLine, type ReceiptSource } from "./receipt";

/** The host caps a history or activity read at this many rows; a full page means "this many or more". */
export const HOST_PAGE = 1000;

export const receiptRegistry = createReceiptRegistry();

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const onDevice = (ctx: ReceiptContext) => `On ${ctx.device}`;
const installed = (id: string) => { const a = appById.peek().get(id); return !!a && a.enabled !== false; };
const appName = (id: string, fallback: string) => appById.peek().get(id)?.manifest.name ?? fallback;

// One read of the retention settings per receipt, shared by the lines that need it.
function retentionFor(ctx: ReceiptContext): Promise<RetentionView | null> {
  const read = () => api.dpRetention().catch(() => null);
  return ctx.once ? ctx.once("retention", read) : read();
}
const keepsForDays = (d: number | undefined, fallback: string) => (d === undefined ? fallback : d === 0 ? "until you delete it" : `for ${d === 1 ? "1 day" : `${d} days`}`);

// ---------------------------------------------------------------- the lines

/** Browsing history, today: visits by you and by the agent, kept by the host. Forget clears today's, the same call as
 * Settings › Privacy and data › Delete browsing data with the range "Today". */
export const historySource: ReceiptSource = {
  id: "history", order: 10,
  async read(ctx) {
    const since = startOfDay(ctx.now);
    const [r, ret] = await Promise.all([api.historyList({ since, limit: HOST_PAGE }), retentionFor(ctx)]);
    const n = r.entries.length;
    return {
      id: "history", label: "Browsing history today", count: n, capped: n >= HOST_PAGE, unit: ["visit", "visits"], today: n,
      where: onDevice(ctx), keepsFor: keepsForDays(ret?.classes.history.days, "until you delete it"),
      undoable: false, forgetWhat: "today's browsing history",
      note: "Visits by you and by the agent. Passwords and bookmarks are not part of it.",
      forget: async () => { await clearBrowsingHistory({ since: startOfDay(Date.now()) }); return { forgot: true }; },
    };
  },
};

/** Half-remembered: the layouts Mini noted (labs.recall). Listed while anything is kept, lab on or off. */
export const layoutsSource: ReceiptSource = {
  id: "layouts", order: 20,
  read(ctx) {
    const all = keptLayouts(ctx.now);
    if (!all.length) return null;
    const since = startOfDay(ctx.now);
    return {
      id: "layouts", label: "Layouts Mini remembers", count: all.length, unit: ["layout", "layouts"],
      today: all.filter((e) => e.until >= since).length,
      where: onDevice(ctx), keepsFor: `for ${RECALL_DAYS} days`, undoable: false, forgetWhat: "your layout history",
      note: all.some((e) => e.panes.some((p) => p.title) || !!e.dock?.title)
        ? "Which apps were open, how they were split, and the titles they showed (Keep titles too). No page text."
        : "Only which apps were open and how they were split. No page text or titles.",
      forget: async () => { forgetLayoutHistory(); return { forgot: true }; },
    };
  },
};

/** The launcher's "Pick up again": what was opened from it, by name (state/openedLately.ts). */
export const openedSource: ReceiptSource = {
  id: "opened", order: 22,
  read(ctx) {
    reloadOpened(ctx.now);
    const all = openedList.peek();
    if (!all.length) return null;
    const since = startOfDay(ctx.now);
    return {
      id: "opened", label: "Things opened from the command bar", count: all.length, unit: ["thing", "things"],
      today: all.filter((o) => o.at >= since).length,
      where: onDevice(ctx), keepsFor: `for ${OPENED_DAYS} days`, undoable: false, forgetWhat: "what you opened from the command bar",
      note: "Names of notes, files, pages, chats and tasks. Nothing of what is in them.",
      forget: async () => { clearOpened(); return { forgot: true }; },
    };
  },
};

/** Removed workspaces whose name, folder and layout Mini kept so they can be added back (flow ACC-08). */
export const keptWorkspacesSource: ReceiptSource = {
  id: "removed-workspaces", order: 25,
  read(ctx) {
    const all = keptWorkspaces.peek();
    if (!all.length) return null;
    const since = startOfDay(ctx.now);
    return {
      id: "removed-workspaces", label: "Removed workspaces kept to add back", count: all.length, unit: ["workspace", "workspaces"],
      today: all.filter((e) => e.removedAt >= since).length,
      where: onDevice(ctx), keepsFor: "until you add them back or delete them", undoable: false, forgetWhat: "the removed workspaces Mini kept",
      note: "Each one's name, folder path and layout. Files in their folders are not part of it.",
      forget: async () => { forgetAllKept(); return { forgot: true }; },
    };
  },
};

/** Journal: drafts and kept lines in this workspace. Forget is the Journal's own, with its own Undo. */
export const journalSource: ReceiptSource = {
  id: "journal", order: 30,
  read(ctx) {
    const s = dissolve(journal.peek(), ctx.now);
    const entries = s.entries.filter((e) => e.kind !== "gap");
    if (!entries.length && !s.quiet.length) return null;
    const since = startOfDay(ctx.now);
    const p = journalPrefs.peek();
    return {
      id: "journal", label: "Journal entries in this workspace", count: entries.length, unit: ["entry", "entries"],
      today: entries.filter((e) => e.at >= since).length,
      where: onDevice(ctx), keepsFor: p.keepAll ? `for ${daysWord(p.keepFor)}` : `drafts until midnight, kept ones for ${daysWord(p.keepFor)}`,
      undoable: true, forgetWhat: "the journal of this workspace",
      forget: async () => ({ forgot: forgetJournal(), said: true }),
    };
  },
};

/** Desk Tape (labs.tape): the moments of the desk, with each pane's address. Listed while anything is kept, lab on or off. */
export const tapeSource: ReceiptSource = {
  id: "tape", order: 35,
  read(ctx) {
    const moments = keptTape(ctx.now).moments;
    if (!moments.length) return null;
    const since = startOfDay(ctx.now);
    return {
      id: "tape", label: "Moments in the desk history", count: moments.length, unit: ["moment", "moments"],
      today: moments.filter((m) => m.until >= since).length,
      where: onDevice(ctx), keepsFor: `for ${TAPE_DAYS} days`, undoable: false, forgetWhat: "the desk history",
      note: "How the desk was laid out and each page's address (host and path only, no sign-in or query). No page text. Private panes are blank.",
      forget: async () => { forgetTape(); return { forgot: true }; },
    };
  },
};

/** Cairn: stones in this workspace. Forget empties them all, and can be undone for a while. */
export const stonesSource: ReceiptSource = {
  id: "stones", order: 40,
  read(ctx) {
    if (!labCairn.peek()) return null; // lab off: nothing about stones is shown (stored ones stay for when it is turned back on)
    const s = prune(cairnState.peek(), ctx.now);
    const live = s.stones.filter((x) => x.state !== "dissolved");
    if (!s.stones.length && !s.notThis.length) return null;
    const since = startOfDay(ctx.now);
    return {
      id: "stones", label: "Pane notes in this workspace", count: live.length, unit: ["note", "notes"],
      today: live.filter((x) => x.createdAt >= since).length,
      where: onDevice(ctx), keepsFor: "drafts until midnight, kept ones for a day",
      undoable: true, forgetWhat: "every pane note in this workspace",
      forget: async () => { const undo = forgetAllStones(); return undo ? { forgot: true, undo } : { forgot: false }; },
    };
  },
};

/** How often apps were opened and their actions pressed (counts only), kept by the host for widget suggestions. */
export const usageSource: ReceiptSource = {
  id: "usage", order: 50,
  async read(ctx) {
    const u = await api.usage();
    if (!u.enabled && !u.apps.length) return null;
    return {
      id: "usage", label: "App use counts", count: u.apps.length, unit: ["app", "apps"],
      where: onDevice(ctx), keepsFor: `for ${u.windowDays} days`, undoable: false, forgetWhat: "the app use counts",
      note: "How often you opened each app and pressed its actions. Numbers only, no content.",
      forget: async () => { await api.usageClear(); clearLabUse(); await loadUsage(); return { forgot: true }; },
    };
  },
};

/** The activity log, today. It is the record of what happened, so it cannot be forgotten here. */
export const activitySource: ReceiptSource = {
  id: "activity", order: 60,
  async read(ctx) {
    const [rows, ret] = await Promise.all([api.activity({ since: startOfDay(ctx.now), limit: HOST_PAGE }), retentionFor(ctx)]);
    const info = ret?.classes.audit;
    const held = info?.source === "org_hold" || info?.source === "org_max";
    return {
      id: "activity", label: "Activity log today", count: rows.length, capped: rows.length >= HOST_PAGE, unit: ["entry", "entries"], today: rows.length,
      where: onDevice(ctx), keepsFor: keepsForDays(info?.days, "for as long as How long Mini keeps things says"),
      note: held ? "Your organization sets how long this stays, so it can't be deleted here." : "The record of what Mini and its apps did. It can't be deleted here. Change how long it stays under How long Mini keeps things.",
    };
  },
};

/** Look again (Browser lab): page text the Browser keeps. Counted and forgotten inside the Browser. */
export const lookAgainSource: ReceiptSource = {
  id: "lookagain", order: 70,
  async read(ctx) {
    const lab = labById("lookagain");
    if (!installed(BROWSER_APP) || !lab || !(await readLab(lab))) return null;
    const name = appName(BROWSER_APP, "Browser");
    return {
      id: "lookagain", label: "Page text kept to show what changed", where: onDevice(ctx), keepsFor: "for 30 days",
      keptBy: { appId: BROWSER_APP, name }, note: `${capital(name)} counts and forgets these on its History page. Never from private tabs.`,
    };
  },
};

/** Find pages by what they said (Browser lab): the words of pages read. Counted and forgotten inside the Browser. */
export const pageWordsSource: ReceiptSource = {
  id: "pagewords", order: 70.5,
  async read(ctx) {
    const lab = labById("pagewords");
    if (!installed(BROWSER_APP) || !lab || !(await readLab(lab))) return null;
    const name = appName(BROWSER_APP, "Browser");
    return {
      id: "pagewords", label: "Words of pages you read", where: onDevice(ctx), keepsFor: "for as long as their history",
      keptBy: { appId: BROWSER_APP, name }, note: `${capital(name)} counts and forgets these on its History page. Never from private tabs.`,
    };
  },
};

/** The Browser's downloads list (the files themselves are yours, wherever you saved them). */
export const downloadsSource: ReceiptSource = {
  id: "downloads", order: 71,
  read(ctx) {
    if (!installed(BROWSER_APP)) return null;
    const name = appName(BROWSER_APP, "Browser");
    return {
      id: "downloads", label: "Downloads list", where: onDevice(ctx), keepsFor: "until you clear it",
      keptBy: { appId: BROWSER_APP, name }, note: `Clear it from the downloads button in ${name}. The files you saved stay where you saved them.`,
    };
  },
};

/** Cookies and site data: kept by the browser engine for each site. There is no button for the personal profile yet. */
export const cookiesSource: ReceiptSource = {
  id: "cookies", order: 72,
  read(ctx) {
    if (!installed(BROWSER_APP)) return null;
    return {
      id: "cookies", label: "Cookies and site data", where: onDevice(ctx), keepsFor: "until each site lets them go",
      note: "Kept by the browser engine, one set per site. Private tabs delete theirs when they close. Mini can't count or clear your personal profile's from here yet.",
    };
  },
};

/** What the Agent remembers: notes it keeps and forgets in its own Memory sheet. */
export const agentMemorySource: ReceiptSource = {
  id: "agent-memory", order: 80,
  read(ctx) {
    if (!installed(AGENT_APP)) return null;
    const name = appName(AGENT_APP, "Agent");
    return {
      id: "agent-memory", label: "Agent memory notes", where: onDevice(ctx), keepsFor: "until you forget them",
      keptBy: { appId: AGENT_APP, name }, note: `Open ${name}'s Memory to see each note and forget it.`,
    };
  },
};

export const RECEIPT_SOURCES: readonly ReceiptSource[] = [historySource, layoutsSource, openedSource, keptWorkspacesSource, journalSource, tapeSource, stonesSource, usageSource, activitySource, lookAgainSource, pageWordsSource, downloadsSource, cookiesSource, agentMemorySource];

let wired = false;
/** Add the built-in sources. Idempotent. */
export function wireReceiptSources(): void {
  if (wired) return;
  wired = true;
  for (const s of RECEIPT_SOURCES) receiptRegistry.add(s);
}

/** Today's receipt, read now. */
export async function readReceipt(now = Date.now()): Promise<Receipt> {
  wireReceiptSources();
  return receiptRegistry.read({ now, device: deviceWord() });
}

export type { ReceiptLine };
