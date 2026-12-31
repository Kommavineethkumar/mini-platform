// Publishes the Agent's chats and live runs to Mini's sidebar (`shell.sidebar`, CONTRACT § 3.4) and answers what the
// person does there: `sidebar.activate` opens a chat (or a run's chat), `sidebar.action` manages chats or stops a run.
import { pathName } from "@mini/kit/src/nativePath";
import type { Mini, SidebarEntry } from "@mini/sdk";
import { botStateLine } from "../core/bot-standing-words";
import { placeToName, runPlace } from "../core/madeThings";
import { runMayShare } from "../core/run-card";
import { followRename, renameOf, workspacePath } from "../core/stain-carry";
import { noteOf, writtenSpotOf } from "../core/stain-copies";
import { moreOf, morePlaceRows, placeActions, placeStateOf, spotOf, UNDO_PLACE, type ItemRef, type MorePlaceRow, type PlaceState } from "../core/place";
import type { ConversationSummary, FileRecord, Run } from "../core/types";
import { chatMarks, marksTeller, type GravityWord, type PostMarks } from "../core/placeMarks";
import { fileElsewhere } from "../core/worksIn";
import { forgetMore, forgetSpot, goBack, itemRefs, keepMore, keepSpot, pinChat, placesFor, restoreMore, undoUnpin } from "./chatPlace";
import type { Controller } from "./controller";
import { shownRunStatus } from "./childRequests";
import { openInEditor } from "./common";
import { gravityLab } from "./gravity";
import { gitRenames } from "./kinGitMoves";
import { KinMovesHeard, type HeardMove } from "./kinMovedHeard";
import { liveRowTitle } from "./run/summary";

const MAX_CHATS = 40;
const live = (s?: string) => s === "running" || s === "waiting";

/** The chats that get a row, in the sidebar's order: pinned first, then newest first, archived chats left out. */
const shownChats = (convs: readonly ConversationSummary[]): ConversationSummary[] =>
  [...convs].filter((c) => !c.archived).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt).slice(0, MAX_CHATS);

/**
 * Pinned chats first, then newest first (archived chats are left out), and one `run` entry under each chat whose run
 * is still going. `running` is the chat this view drives, or every chat it has a run in (several can go at once). A pinned
 * chat is a place (core/place.ts): its row offers the place actions, by `place`'s word on its kept spot. A chat copied from
 * another (Passing paper's Copy, `view.duplicate`, or Fork: core/branch.ts `forkConversation` keeps `forkOf`) names that chat's
 * row as Kin `forked` (CONTRACT § 3.4), ids only, while that chat has a row here too: one archived, deleted or past the list's
 * end could not be named, so the link goes. A running run's row names the step it is on (AGT-02, `liveRowTitle`: a run the
 * person started, read from `runs`, the latest copy of each), else "Working…". One that failed out of sight has its row until the chat
 * is opened. Pure, tested.
 */
export function chatEntries(convs: readonly ConversationSummary[], openId?: string, running?: string | ReadonlySet<string>, place: (c: ConversationSummary) => PlaceState = () => null, runs?: Readonly<Record<string, Run | undefined>>, more: (c: ConversationSummary) => readonly MorePlaceRow[] = () => []): SidebarEntry[] {
  const out: SidebarEntry[] = [];
  const isRunning = (id: string) => (typeof running === "string" ? running === id : !!running?.has(id));
  const shown = shownChats(convs);
  const rows = new Set(shown.map((c) => c.id));
  for (const c of shown) {
    const going = live(c.lastStatus) || isRunning(c.id);
    const interrupted = c.lastStatus === "interrupted" && !going;
    // The chat's kept status says how its run began and ended; that it waits for the person, the run itself says, or the
    // helper it waits on (`shownRunStatus`), as the chat's own row in the Agent does.
    const own = c.lastRunId ? runs?.[c.lastRunId] : undefined;
    const waits = c.lastStatus === "waiting" || (going && own?.conversationId === c.id && shownRunStatus({ runs: (runs ?? {}) as Record<string, Run>, sessions: isRunning(c.id) ? { [c.id]: { running: true, runId: own.id, queue: [] } } : {} }, own) === "waiting");
    // A run that failed while nobody looked says so until its chat is opened; the dot alone read as an answer to come back to.
    const failed = c.lastStatus === "error" && !going && !!c.unread && c.id !== openId;
    // A bot that stopped itself says so on the row, whether or not something new was said: rows show no subtitle unless asked to.
    const stopped = !!(c.bot && c.botHealth?.circuitOpen);
    const original = c.forkOf?.conversationId;
    out.push({
      id: c.id,
      kind: "chat",
      title: c.title || "New chat",
      ...(stopped ? { subtitle: botStateLine({ why: "circuit" }) } : {}),
      lastActiveAt: c.updatedAt,
      state: { active: c.id === openId, agent: going, unread: interrupted || waits || (!!c.unread && c.id !== openId), ...(stopped && !going ? { badge: "Stopped" } : {}) },
      actions: [
        ...(c.pinned ? placeActions(place(c), more(c)) : [{ id: "pin", label: "Pin to top" }]),
        { id: "archive", label: "Archive" },
      ],
      ...(original && original !== c.id && rows.has(original) ? { from: [{ rel: "forked" as const, id: original }] } : {}),
    });
    if ((going || interrupted || failed) && c.lastRunId) {
      const candidate = runs?.[c.lastRunId];
      const run = candidate?.conversationId === c.id ? candidate : undefined;
      const paused = run && live(run.status) && run.paused;
      const liveTitle = paused ? (run.takenOver ? "Taken over" : "Paused") : liveRowTitle(run);
      out.push({
        id: `run:${c.lastRunId}`,
        kind: "run",
        title: interrupted ? "Interrupted" : failed ? "Didn't finish" : waits ? "Needs your approval" : liveTitle,
        // A flat list (Tabs, sorted by recency or weight) does not nest the row under its chat: name the chat it belongs to.
        subtitle: c.title || "New chat",
        parentId: c.id,
        lastActiveAt: c.updatedAt,
        state: { agent: going, loading: going && !waits && !paused, ...(interrupted || failed ? { unread: true } : {}) },
        actions: interrupted ? [{ id: "resume", label: "Resume" }, { id: "discard", label: "Discard", destructive: true }] : failed ? [] : [{ id: "stop", label: "Stop run", destructive: true }],
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- Kin: what a run made or found (CONTRACT § 3.4 `from`, `made`, `found`)

/** Found rows under one chat, and in all. */
export const MAX_FOUND = 3;
const MAX_FOUND_ALL = 40;
const MAX_FOUND_TITLE = 120;
/** The part of a run the found rows read. */
export type FoundRun = Pick<Run, "id" | "conversationId" | "sources" | "files" | "context" | "steps" | "startedAt" | "endedAt" | "tabId" | "parentRunId" | "rootConversationId" | "private"> & Pick<Partial<Run>, "skillsContext">;

const clipTitle = (t: string) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > MAX_FOUND_TITLE ? `${s.slice(0, MAX_FOUND_TITLE - 1)}…` : s; };
/** A web address as a found row keeps it: http(s) only, origin and path (no query or fragment, which can hold tokens). */
function pageOf(url: string): { url: string; host: string } | undefined {
  try {
    const u = new URL(url);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return undefined;
    return { url: `${u.origin}${u.pathname}`, host: u.hostname.replace(/^www\./, "") };
  } catch { return undefined; }
}

/** A run whose findings may cross into the sidebar (core/run-card.ts, shared with the run card on the phone). */
export { runMayShare };

/** One found row before it is a sidebar entry: the run it came from, its place in that run, and what it shows and offers. */
interface FoundSpot {
  run: FoundRun;
  /** `f<n>` (a file record), `u<n>` (a step that changed a note) or `p<n>` (a cited page): its place in `run`. */
  key: string;
  title: string;
  url?: string;
  rel: "found" | "made";
  opens: "file" | "note" | false;
  /** The Notes id of a note row, kept here only to read it back (`foundNoteOf`); it never goes into the entry. */
  note?: string;
  /** The path of a file row the Editor opens, kept here only to read it back (`foundFileOf`); it never goes into the entry. */
  path?: string;
  /**
   * Round two hundred and forty: for a row a sub-agent wrote (`run` is the sub-agent's own run), the chat's run that handed it
   * the work, which is where the row was opened from (`chatKinFrom`).
   */
  lead?: FoundRun;
}

/** The chat a run belongs to: a run's own, or (round two hundred and forty) a sub-agent run's root chat. */
const chatOfRun = (r: Pick<FoundRun, "conversationId" | "parentRunId" | "rootConversationId">): string | undefined =>
  r.parentRunId ? r.rootConversationId : r.conversationId;

/** How deep sub-agents go under one of a chat's runs (the loop stops a sub-agent's own hand-off at depth 2), and how many. */
const MAX_SUB_DEPTH = 2;
const MAX_SUB_RUNS = 24;

/** A sub-agent run under one of a chat's runs, and whether what it did may cross into the sidebar. */
interface SubRun { run: FoundRun; shares: boolean }

/**
 * Kin, round two hundred and forty: the sub-agent runs `lead` (one of the chat `chatId`'s own runs) handed work to, from the
 * runs this view holds (`pool`), in the order its steps handed the work on, each followed by the sub-agents it handed work to
 * in turn (at most `MAX_SUB_DEPTH` deep and `MAX_SUB_RUNS` in all). Only a sub-agent the lead's own step names (`subRunId` of
 * an `agent.delegate.v1` step, or of a child of a parallel one) and whose record names the lead back (`parentRunId`) and the
 * same chat (`rootConversationId`): never a bot the work was handed to (`subBotId`, a hand-off), a task-graph node, a step only
 * simulated, or a sub-agent that worked in a git worktree of its own (`isolation: "worktree"`: its files are another
 * checkout's). A sub-agent that may not share (`runMayShare`), and every one under it, `shares: false`. Pure.
 */
function subRuns(lead: FoundRun, chatId: string, pool: readonly FoundRun[]): SubRun[] {
  const byId = new Map<string, FoundRun>();
  for (const r of pool) if (r?.parentRunId && r.rootConversationId === chatId) byId.set(r.id, r);
  if (!byId.size) return [];
  const out: SubRun[] = [];
  const seen = new Set<string>([lead.id]);
  const visit = (parent: FoundRun, depth: number, shares: boolean) => {
    for (const step of parent.steps ?? []) {
      if (step?.kind !== "tool" || step.virtual !== "delegate" || step.simulated || step.subBotId) continue;
      const input = step.input && typeof step.input === "object" ? (step.input as { isolation?: unknown }) : undefined;
      if (input?.isolation === "worktree") continue;
      for (const id of [step.subRunId, ...(step.children ?? []).map((ch) => ch?.subRunId)]) {
        const child = id ? byId.get(id) : undefined;
        if (!child || seen.has(child.id) || child.parentRunId !== parent.id || out.length >= MAX_SUB_RUNS) continue;
        seen.add(child.id);
        const its = shares && runMayShare(child);
        out.push({ run: child, shares: its });
        if (depth < MAX_SUB_DEPTH) visit(child, depth + 1, its);
      }
    }
  };
  visit(lead, 1, true);
  return out;
}

/** The most older runs of one chat looked through for what they wrote and cited (rounds two hundred and thirteen and sixteen). */
const MAX_OLDER_RUNS = 50;

/**
 * What a step did to a note in Notes, for the notes a chat's older runs carry: `true` for one that created, changed or restored
 * it, `false` for one that moved it to Trash or deleted it (`notes.delete.v1`), undefined for any other step, one that failed
 * or one only simulated.
 */
function noteEvent(step: FoundRun["steps"][number] | undefined): { id: string; there: boolean } | undefined {
  if (step?.kind !== "tool" || step.status !== "ok" || step.simulated) return undefined;
  const a = step.action;
  if (a === "notes.create.v1" || a === "notes.update.v1") {
    const id = noteOf(step);
    return id ? { id, there: true } : undefined;
  }
  if (a !== "notes.delete.v1" && a !== "notes.restore.v1") return undefined;
  const raw = step.input && typeof step.input === "object" ? (step.input as { id?: unknown }).id : undefined;
  return typeof raw === "string" && /^n_[a-z0-9]{1,40}$/.test(raw) ? { id: raw, there: a === "notes.restore.v1" } : undefined;
}

/**
 * Kin, round two hundred and nineteen: where a file a run wrote is now, after the renames the chat's runs made since. Answers
 * the path as written when nothing moved it, the path it has now when a later step renamed it (or a folder holding it), and
 * undefined when a run that may not share renamed it: that run's new name stays in that run, so the row goes.
 */
type FollowPath = (run: FoundRun, at: number, path: string) => string | undefined;

/**
 * A rename one of a chat's runs made, in the order the chat's runs ran (`order`) and, inside its run, when it started; or
 * (round two hundred and thirty-seven, `person`) one the person made in Files, which Mini's window told when it heard it (`at`).
 */
interface FoundMove { order: number; at: number; from: string; to: string; shares: boolean; person?: true }

/**
 * Kin, round two hundred and nineteen: the renames a chat's runs `chain` (oldest first, the newest run last) made with Files'
 * own `files.rename.v1` (a step that ran, not simulated; `renameOf` reads its answer), as a `FollowPath`. A file record
 * follows each rename made after it was written: a later step of its own run, or any step of a newer run, in order (a file
 * renamed twice ends at its last name; a folder renamed takes the files inside it along, `followRename`). Only workspace
 * paths are followed (`workspacePath`, the paths Files and the Editor name); a run this view does not hold is not read.
 * Round two hundred and thirty-seven: with `heard`, the renames the person made in Files too (`withPersonMoves`), each moving
 * any file written before it, whichever run wrote it. Pure.
 */
function followMoves(chain: readonly FoundRun[], heard: readonly HeardMove[] = [], kidsOf: (r: FoundRun) => readonly SubRun[] = () => []): FollowPath {
  const order = new Map(chain.map((r, i) => [r.id, i] as const));
  const runMoves: FoundMove[] = [];
  chain.forEach((r, i) => {
    const own: FoundMove[] = [];
    const hear = (from: FoundRun, shares: boolean) => {
      for (const step of from.steps ?? []) {
        if (step?.kind !== "tool" || step.status !== "ok" || step.simulated || !step.action) continue;
        const m = renameOf(step.action, step.output);
        if (m) own.push({ order: i, at: step.startedAt ?? 0, from: m.from, to: m.to, shares });
      }
    };
    const lead = runMayShare(r);
    hear(r, lead);
    // Round two hundred and forty: a file a sub-agent of this run wrote is read in this run's place, and a rename a sub-agent
    // made is woven among this run's own by when it started (one that may not share takes the row away, as a run's does).
    const kids = kidsOf(r);
    for (const k of kids) {
      order.set(k.run.id, i);
      hear(k.run, lead && k.shares);
    }
    if (kids.length) own.sort((a, b) => a.at - b.at);
    runMoves.push(...own);
  });
  const moves = withPersonMoves(runMoves, heard);
  return (run, at, path) => {
    const k = order.get(run.id);
    const start = workspacePath(path);
    if (k === undefined || !start || !moves.length) return path;
    let now = start;
    for (const m of moves) {
      // Round two hundred and thirty-seven: the person's rename moves a file written before it, whichever run wrote it.
      if (m.person ? m.at < at : m.order < k || (m.order === k && m.at < at)) continue;
      const next = followRename(now, m.from, m.to);
      if (next === now) continue;
      if (!m.shares) return undefined;
      now = next;
    }
    return now === start ? path : now;
  };
}

/**
 * Kin, round two hundred and thirty-seven: the chat's runs' renames `runMoves` (in the order they ran) with the renames the
 * person made in Files that Mini's window told this view (`heard`, workspace paths only), each placed among them by when it
 * was heard: before the first run's rename that started after it. A person's rename always shares (the new name is the
 * person's own, in Files). Pure.
 */
function withPersonMoves(runMoves: readonly FoundMove[], heard: readonly HeardMove[]): FoundMove[] {
  const person = heard
    .filter((m) => workspacePath(m.from) === m.from && workspacePath(m.to) === m.to && m.from !== m.to)
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.at - b.m.at || a.i - b.i)
    .map(({ m }): FoundMove => ({ order: -1, at: m.at, from: m.from, to: m.to, shares: true, person: true }));
  if (!person.length) return [...runMoves];
  const out: FoundMove[] = [];
  let j = 0;
  for (const m of runMoves) {
    while (j < person.length && (person[j]?.at ?? 0) <= m.at) { const p = person[j++]; if (p) out.push(p); }
    out.push(m);
  }
  while (j < person.length) { const p = person[j++]; if (p) out.push(p); }
  return out;
}

/**
 * What one run wrote, as rows in its record order: its file records (made or changed), then the notes it changed. With
 * `follow` (round two hundred and nineteen), a file a later step renamed is named and opened where it is now.
 */
function writtenSpots(run: FoundRun, follow?: FollowPath): FoundSpot[] {
  const out: FoundSpot[] = [];
  (run.files ?? []).forEach((f, i) => {
    // Only a record that says the file was not there before counts as made (core/files.ts: doubt counts as existing).
    const written = foundFilePath(f);
    const path = written && follow ? follow(run, f.at, written) : written;
    // Renamed by a run that may not share: its new name is not shown, and the old one no longer opens anything.
    if (written && !path) return;
    const name = path && path !== written ? pathName(path).trim() : f.title?.trim() || f.path?.split(/[\\/]/).filter(Boolean).pop()?.trim();
    const note = path ? undefined : foundNoteId(f);
    if (name) out.push({ run, key: `f${i}`, title: name, rel: f.existed === false ? "made" : "found", opens: path ? "file" : note ? "note" : false, ...(note ? { note } : {}), ...(path ? { path } : {}) });
  });
  // Round two hundred and ten: a note the run changed in Notes (`notes.update.v1`, kept as a step, not a file record) is
  // found by it, after the files and before the pages, and opens in Notes the same way (`openFoundNote`).
  for (const { at, title, note } of changedNotes(run)) out.push({ run, key: `u${at}`, title, rel: "found", opens: "note", note });
  return out;
}

/** The key a written row is named once by: its path now, else its Notes id; undefined for a row with neither. */
const writtenKey = (s: FoundSpot): string | undefined => (s.path ? `f:${s.path}` : s.note ? `n:${s.note}` : undefined);

/**
 * Kin, round two hundred and forty: what one of the chat's runs `lead` wrote, then what the sub-agents it handed work to wrote
 * (`kids`, `subRuns`, in that order): their files written at a path and the notes they made or changed in Notes, each row with
 * its own sub-agent run and place (`found:<sub-agent run>:f<n>` or `u<n>`) and the lead it worked under. A file or note the lead
 * or an earlier sub-agent already names is not listed again; a sub-agent's record with neither a path nor a Notes id is not
 * carried, and nothing comes from a sub-agent that may not share. Pure.
 */
function familyWritten(lead: FoundRun, kids: readonly SubRun[], follow?: FollowPath): FoundSpot[] {
  const out = writtenSpots(lead, follow);
  if (!kids.length) return out;
  const named = new Set(out.map(writtenKey).filter((k): k is string => !!k));
  for (const k of kids) {
    if (!k.shares) continue;
    for (const spot of writtenSpots(k.run, follow)) {
      const key = writtenKey(spot);
      if (!key || named.has(key)) continue;
      named.add(key);
      out.push({ ...spot, lead });
    }
  }
  return out;
}

/** The steps of `lead` and its sub-agents `kids`, in the order they started (a run's own steps in their order). Pure. */
function familySteps(lead: FoundRun, kids: readonly SubRun[]): FoundRun["steps"] {
  const own = lead.steps ?? [];
  if (!kids.length) return own;
  return [own, ...kids.map((k) => k.run.steps ?? [])].flat().map((step, i) => ({ step, i }))
    .sort((a, b) => (a.step?.startedAt ?? 0) - (b.step?.startedAt ?? 0) || a.i - b.i).map(({ step }) => step);
}

/** The pages one run cited, as rows: http(s) only, origin and path (`pageOf`), each once, in the order cited. */
function pageSpots(run: FoundRun): FoundSpot[] {
  const out: FoundSpot[] = [];
  const seen = new Set<string>();
  (run.sources ?? []).forEach((src, i) => {
    // A page that was only linked from another was never opened, so it is not something the run found.
    const p = typeof src?.url === "string" && src.how !== "linked" ? pageOf(src.url) : undefined;
    if (!p || seen.has(p.url)) return;
    seen.add(p.url);
    out.push({ run, key: `p${i}`, title: src.title?.trim() || p.host, url: p.url, rel: "found", opens: false });
  });
  return out;
}

/**
 * The rows one chat lists, in order and cut to `MAX_FOUND`: its newest run's files (made or changed) and the notes it changed,
 * then the files and notes the chat's older runs wrote (round two hundred and thirteen: notes; round two hundred and sixteen:
 * files written at a path), the newest run first, then the pages the newest run cited, then (round two hundred and sixteen)
 * the pages the older runs cited, the newest run first. Nothing when the newest run is not held or may not share; an older
 * run that may not share carries nothing. Each note, file and page once, named by the newest run that touched it; a note the
 * chat's later steps moved to Trash or deleted is left out (until a later step restored it). A file a later step of the chat's
 * runs renamed is named, matched and opened by its name now (round two hundred and nineteen, `followMoves`). Round two hundred
 * and forty: each run's writes are followed by what the sub-agents it handed work to wrote (`subRuns`, `familyWritten`), from
 * the sub-agent runs this view holds, whose renames are followed too. Pure.
 */
function foundSpots(chatId: string, run: FoundRun | undefined, older: readonly FoundRun[] = [], heard: readonly HeardMove[] = []): FoundSpot[] {
  if (!run || run.conversationId !== chatId || run.parentRunId || !runMayShare(run)) return [];
  const runs = olderRuns(chatId, run, older);
  // Round two hundred and forty: the sub-agents each of the chat's runs handed work to, from the runs this view holds.
  const kids = new Map<string, SubRun[]>();
  const kidsOf = (r: FoundRun): SubRun[] => {
    let hit = kids.get(r.id);
    if (!hit) { hit = subRuns(r, chatId, older); kids.set(r.id, hit); }
    return hit;
  };
  // Round two hundred and nineteen: a file the chat's runs renamed since it was written is listed by its name now; round two
  // hundred and thirty-seven: and one the person renamed in Files since (`heard`, as Mini's window told it).
  const follow = followMoves([...runs].reverse().concat(run), heard, kidsOf);
  const out: FoundSpot[] = familyWritten(run, kidsOf(run), follow);
  if (out.length < MAX_FOUND) out.push(...olderWritten(run, runs, MAX_FOUND - out.length, follow, kidsOf));
  const pages = pageSpots(run);
  out.push(...pages);
  if (out.length < MAX_FOUND) out.push(...olderPages(pages, runs, MAX_FOUND - out.length));
  return out.slice(0, MAX_FOUND);
}

/** A chat's older runs this view holds (other than `newest`), newest first, at most `MAX_OLDER_RUNS`. */
function olderRuns(chatId: string, newest: FoundRun, older: readonly FoundRun[]): FoundRun[] {
  return older
    .filter((r) => r && r.id !== newest.id && r.conversationId === chatId && !r.parentRunId)
    .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, MAX_OLDER_RUNS);
}

/**
 * Kin, rounds two hundred and thirteen and sixteen: the notes a chat's older runs `runs` (newest first) made or changed in
 * Notes, and the files they wrote at a path, at most `room`, newest run first. A note or file the newest run already lists, or
 * a newer older run named, is not listed again; a note whose last word in the chat (the newest step on it, across the runs
 * from `newest` back) moved it to Trash or deleted it is left out. A record with neither a Notes id nor a path is not carried.
 * Each row keeps its own run and place (`f<n>` for a record, `u<n>` for a note it changed), so it reads back from that run
 * (`foundNoteOf`, `foundFileOf`). Pure.
 */
function olderWritten(newest: FoundRun, runs: readonly FoundRun[], room: number, follow?: FollowPath, kidsOf: (r: FoundRun) => readonly SubRun[] = () => []): FoundSpot[] {
  if (room <= 0) return [];
  // Whether each note is still there after the chat's newest step on it, filled from the newest run back (round two hundred
  // and forty: a run's sub-agents' steps among its own, by when they started).
  const there = new Map<string, boolean>();
  const hear = (r: FoundRun) => {
    const steps = familySteps(r, kidsOf(r));
    for (let i = steps.length - 1; i >= 0; i--) {
      const ev = noteEvent(steps[i]);
      if (ev && !there.has(ev.id)) there.set(ev.id, ev.there);
    }
  };
  hear(newest);
  // Notes and files the newest run (and its sub-agents) names itself (made or changed) are its rows already.
  const named = new Set<string>();
  for (const s of familyWritten(newest, kidsOf(newest), follow)) {
    if (s.note) named.add(`n:${s.note}`);
    if (s.path) named.add(`f:${s.path}`);
  }
  const out: FoundSpot[] = [];
  for (const r of runs) {
    if (out.length >= room) break;
    hear(r);
    if (!runMayShare(r)) continue;
    for (const s of familyWritten(r, kidsOf(r), follow)) {
      if (out.length >= room) break;
      const key = writtenKey(s);
      if (!key || named.has(key) || (s.note && there.get(s.note) === false)) continue;
      named.add(key);
      out.push(s);
    }
  }
  return out;
}

/**
 * Kin, round two hundred and sixteen: the pages a chat's older runs `runs` (newest first) cited, at most `room`, newest run
 * first. A page the newest run cited (`mine`), or a newer older run named, is not listed again; it keeps the newest run's row.
 * Each row keeps its own run and place (`p<n>`). Pure.
 */
function olderPages(mine: readonly FoundSpot[], runs: readonly FoundRun[], room: number): FoundSpot[] {
  if (room <= 0) return [];
  const named = new Set(mine.map((s) => s.url));
  const out: FoundSpot[] = [];
  for (const r of runs) {
    if (out.length >= room) break;
    if (!runMayShare(r)) continue;
    for (const s of pageSpots(r)) {
      if (out.length >= room) break;
      if (named.has(s.url)) continue;
      named.add(s.url);
      out.push(s);
    }
  }
  return out;
}

/**
 * What one chat's newest run found, as sidebar rows (kind `item`) nested under the chat: the files it made or changed first,
 * then the notes it changed, then (round two hundred and thirteen) the notes the chat's older runs `older` made or changed
 * and (round two hundred and sixteen) the files they wrote, then the pages it cited, then (round two hundred and sixteen) the
 * pages the older runs cited, at most `MAX_FOUND` (`foundSpots`). Each carries a Kin link from the chat's own row (same app, ids only): `made`
 * for a file or note a run created (its record says it did not exist before: a `x.create.v1` result, or a path the pre-write
 * check found free), so Rooms shows it as "made by it"; `found` for a file it changed or might have (on doubt it existed), a
 * note it changed and a page it cited, "found by it". Nothing for a newest run that may not share (`runMayShare`). A file whose
 * path is in `gone` (round two hundred and thirty-one, `goneHeld`) keeps its row but offers no Open in the Editor. Pure, tested.
 */
export function foundEntries(conv: Pick<ConversationSummary, "id" | "title" | "updatedAt">, run: FoundRun | undefined, older: readonly FoundRun[] = [], gone?: ReadonlySet<string>, heard: readonly HeardMove[] = []): SidebarEntry[] {
  const chat = conv.title || "New chat";
  return foundSpots(conv.id, run, older, heard).map(({ run: from, key, title, url, rel, path, opens: may }) => {
    // Round two hundred and thirty-one: a file a press found gone (`gone`, by its path) is still listed, but no longer offered.
    const opens = may === "file" && path && gone?.has(path) ? false : may;
    return {
    // The row's id names its own run and its place there, never a note's id or a path.
    id: `found:${from.id}:${key}`,
    kind: "item",
    title: clipTitle(title),
    subtitle: `${rel === "made" ? "Made" : "Found"} in ${chat}`,
    ...(url ? { url } : {}),
    parentId: conv.id,
    lastActiveAt: from.endedAt ?? from.startedAt ?? conv.updatedAt,
    from: [{ rel, id: conv.id }],
    // Kin, round two hundred and one: a file on disk can be opened in the Editor from its row, by the Agent on the person's
    // press (`openFoundFile`). Only the action's id goes out, never the path.
    ...(opens === "file" ? { actions: [{ id: FOUND_OPEN_FILE, label: "Open in the Editor" }] } : {}),
    // Round two hundred and seven: a note a run created (round two hundred and ten: or changed) in Notes opens there the same
    // way (`openFoundNote`), by the action's id only, never the note's id.
    ...(opens === "note" ? { actions: [{ id: FOUND_OPEN_NOTE, label: "Open in Notes" }] } : {}),
    };
  });
}

/** Kin, round two hundred and one: the action a found file's row offers, "Open in the Editor". */
export const FOUND_OPEN_FILE = "openFile";

/** The path of a file record the Editor can open (one written at a path, not a note or another app's thing), or undefined. */
function foundFilePath(f: Pick<FileRecord, "path"> | undefined): string | undefined {
  const p = typeof f?.path === "string" ? f.path.trim() : "";
  return p && ![...p].some((ch) => ch.charCodeAt(0) < 32) ? p : undefined;
}

/**
 * The row `id` as its chat lists it now, read back for `openFoundFile` and `openFoundNote`: only while its chat, not archived,
 * still lists that very row (`foundSpots`: the chat's newest run, held and allowed to share, and since rounds two hundred and
 * thirteen and sixteen what the chat's older runs that this view holds wrote and cited). Undefined for a row no longer listed,
 * a row of a run this view does not hold, or any other id. Pure.
 */
function listedSpot(id: string, convs: readonly Pick<ConversationSummary, "id" | "archived" | "lastRunId">[], runs: Readonly<Record<string, FoundRun | undefined>> | undefined, heard: readonly HeardMove[] = []): { spot: FoundSpot; chat: string } | undefined {
  const runId = runOfFound(id);
  if (!runId || !/:[fup]\d{1,4}$/.test(id)) return undefined;
  const run = runs?.[runId];
  // Round two hundred and forty: a row a sub-agent wrote names the sub-agent's run, which belongs to its root chat.
  const chatId = run ? chatOfRun(run) : undefined;
  const chat = chatId ? convs.find((x) => x.id === chatId) : undefined;
  if (!run || !chat?.lastRunId || chat.archived) return undefined;
  const older = Object.values(runs ?? {}).filter((r): r is FoundRun => !!r && chatOfRun(r) === chat.id);
  const spot = foundSpots(chat.id, runs?.[chat.lastRunId], older, heard).find((x) => `found:${x.run.id}:${x.key}` === id);
  return spot ? { spot, chat: chat.id } : undefined;
}

/**
 * The file a found row names (`found:<runId>:f<n>`), read back from the run, for `openFoundFile`: only while its chat, not
 * archived, still lists that very row (`listedSpot`: the chat's newest run, and since round two hundred and sixteen the files
 * the chat's older runs that this view holds wrote), and only for a record written at a path. Undefined for a cited page, a
 * note, a row no longer listed or any other row. Pure, tested.
 */
export function foundFileOf(id: string, convs: readonly Pick<ConversationSummary, "id" | "archived" | "lastRunId">[], runs: Readonly<Record<string, FoundRun | undefined>> | undefined, heard: readonly HeardMove[] = []): { path: string; chat: string; run: FoundRun } | undefined {
  if (!/:f\d{1,4}$/.test(id)) return undefined;
  const hit = listedSpot(id, convs, runs, heard);
  // Round two hundred and forty: a sub-agent's file opens with the chat's run that handed it the work as the one shown.
  return hit && hit.spot.opens === "file" && hit.spot.path ? { path: hit.spot.path, chat: hit.chat, run: hit.spot.lead ?? hit.spot.run } : undefined;
}

/**
 * Kin, round two hundred and thirty-one: the files a press found gone from the workspace, by path, with when it found them so
 * (`openFoundFile`). Kept in memory only, by one sidebar (`publishSidebar`), and never sent anywhere: only the row's action
 * goes, and the path never leaves the Agent.
 */
export type FoundGone = Map<string, number>;

/** The newest moment a run this view holds did anything it keeps a time for: started, ended, ran a step or wrote a file. */
function lastDoneAt(r: FoundRun): number {
  let at = Math.max(r.startedAt ?? 0, r.endedAt ?? 0);
  for (const f of r.files ?? []) at = Math.max(at, f?.at ?? 0);
  for (const step of r.steps ?? []) {
    const s = step as { startedAt?: number; endedAt?: number } | undefined;
    at = Math.max(at, s?.endedAt ?? 0, s?.startedAt ?? 0);
  }
  return at;
}

/**
 * The paths of `gone` that still hold: a mark lapses as soon as any run this view holds did anything after the press found the
 * file gone (it may have written or renamed it back), so the row offers Open in the Editor again and the next press checks
 * again. Empty when nothing is marked. Pure, tested.
 */
export function goneHeld(gone: ReadonlyMap<string, number> | undefined, runs: Readonly<Record<string, FoundRun | undefined>> | undefined, heard: readonly HeardMove[] = []): Set<string> {
  const out = new Set<string>();
  if (!gone?.size) return out;
  let since = 0;
  for (const r of Object.values(runs ?? {})) if (r) since = Math.max(since, lastDoneAt(r));
  // Round two hundred and thirty-seven: a rename the person made in Files since may have put the file back.
  for (const m of heard) since = Math.max(since, m.at);
  for (const [path, at] of gone) if (at >= since) out.add(path);
  return out;
}

/** How long a press waits for the host to say whether the file is there before it opens the Editor as before. */
const GONE_CHECK_MS = 1_500;

/**
 * Kin, round two hundred and thirty-one: true only when the host says plainly that nothing is at `path` in the workspace
 * (`host.fs` `stat`, the read-only, workspace-rooted check the Agent's manifest already declares and its views already use for
 * symlinks; no new grant). On any doubt (no such check here, the person took the folder back, the host refused or did not answer
 * in time, a path outside the workspace, the workspace changed meanwhile) false, so the Editor opens as before and says itself
 * what it finds.
 */
export async function fileGone(c: { mini: Pick<Mini, "context"> & { cap?: unknown }; folderTaken?: () => boolean }, path: string): Promise<boolean> {
  return (await fileState(c, path)) === "gone";
}

/**
 * Kin, round two hundred and forty-three: what the host says plainly of `path` in the workspace, with the same check, the same
 * wait and the same doubts as `fileGone`: `gone` when nothing is there, `there` when it says something is, and null on any
 * doubt (no such check here, the folder taken back, a refusal, no answer in time, an answer that does not say, a path with a
 * placeholder, or the workspace changed meanwhile).
 */
export async function fileState(c: { mini: Pick<Mini, "context"> & { cap?: unknown }; folderTaken?: () => boolean }, path: string): Promise<"gone" | "there" | null> {
  const cap = c.mini.cap;
  if (typeof cap !== "function" || path.includes("${")) return null;
  try { if (c.folderTaken?.()) return null; } catch { return null; }
  const at = c.mini.context?.workspace;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const asked = Promise.resolve((cap as (id: string, op: string, args: unknown) => unknown).call(c.mini, "host.fs", "stat", { path }));
    const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), GONE_CHECK_MS); });
    const st = await Promise.race([asked, late]);
    if (c.mini.context?.workspace !== at || !st || typeof st !== "object") return null;
    const exists = (st as { exists?: unknown }).exists;
    return exists === false ? "gone" : exists === true ? "there" : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Kin, round two hundred and one: the person pressed "Open … in the Editor" on a found file's row. Open it in the Editor, the
 * way the run's own file list does, with the chat as where it was opened from (`chatKinFrom`), so its row joins the chat's
 * thread. Answers `{ done: false }` when the row no longer names a file the Editor can open.
 *
 * Round two hundred and thirty-one: first ask the host whether the file is still in the workspace (`fileGone`). When it plainly
 * is not, nothing opens, the answer says so (`{ done: false, gone: true }`, no path), and the path is marked in `gone` with the
 * time (`now`), so the row stops offering it (`goneHeld`); when it is there again its mark goes. On any doubt it opens as before.
 *
 * Round two hundred and forty-six: with `follow`, a gone file git records as renamed (`gitFollower`) opens where it is now, and
 * the answer names it by its new name (`title`, the row's title from now on, never a path); nothing is marked gone.
 */
export async function openFoundFile(
  c: Pick<Controller, "mini" | "state"> & { folderTaken?: () => boolean },
  id: string,
  gone?: FoundGone,
  now: () => number = Date.now,
  heard: () => readonly HeardMove[] = () => [],
  follow?: GitFollow,
): Promise<{ done: boolean; gone?: true; title?: string }> {
  const first = foundFileOf(id, c.state.convs, c.state.runs, heard());
  if (!first) return { done: false };
  // A file its run wrote in another workspace cannot be asked about from this one: it opens there, and the Editor says how it is.
  const there = fileElsewhere(first.run, undefined, c.mini.context);
  if (there) return { done: openInEditor(c, first.path, undefined, undefined, undefined, there) };
  const missing = await fileGone(c, first.path);
  // The chats may have changed while the host answered (or the person renamed it meanwhile): the row must still name the same file.
  const s = c.state;
  const hit = foundFileOf(id, s.convs, s.runs, heard());
  if (!hit || hit.path !== first.path) return { done: false };
  if (missing) {
    // Round two hundred and forty-six: a file git records as renamed (moved in the Terminal, say) opens where it is now.
    const at = now();
    const to = follow ? (await follow([{ path: hit.path, since: hit.run.startedAt ?? 0 }], at)).get(hit.path) : undefined;
    const t = c.state;
    const moved = to ? foundFileOf(id, t.convs, t.runs, heard()) : undefined;
    if (to && moved?.path === to) {
      gone?.delete(to);
      const conv = t.convs.find((x) => x.id === moved.chat);
      const title = pathName(to) || to;
      return { done: openInEditor(c, to, undefined, undefined, chatKinFrom(conv, t.runs, moved.run)), title };
    }
    if (to) return { done: false };
    gone?.set(hit.path, at);
    return { done: false, gone: true };
  }
  gone?.delete(hit.path);
  const conv = s.convs.find((x) => x.id === hit.chat);
  return { done: openInEditor(c, hit.path, undefined, undefined, chatKinFrom(conv, s.runs, hit.run)) };
}

/**
 * Kin, round two hundred and forty-three: the shell's quiet question, asked as Kin is about to offer a chat's found files (a
 * pulled thread, a found row's menu, the palette), never by the Agent itself: "are these files still there?". Its id only, sent
 * as `sidebar.action` with the rows' ids in `ids`; never a button (no row lists it).
 */
export const FOUND_CHECK_FILES = "kin:there";
/** The most rows one question checks (a pulled thread lists at most 12 relatives). */
export const MAX_FOUND_CHECK = 12;

/**
 * Kin, round two hundred and forty-three: check the found rows `ids` (`found:<run>:f<n>`, at most `MAX_FOUND_CHECK`, each read
 * back only while its chat still lists it, `foundFileOf`) with the same host check a press makes (`fileState`), once per path,
 * all at once. A file the host says plainly is not there is marked in `gone` with the time (`now`), so its row stops offering
 * Open in the Editor before anyone presses it (`goneHeld`); a marked file the host says is there again loses its mark, so its
 * row offers it again. On any doubt nothing changes. Answers the asked rows whose file is marked gone now, by their ids only
 * (never a path), and whether any mark changed.
 *
 * Round two hundred and forty-six: with `follow`, the files found gone are first offered to it, once for the whole question;
 * one git records as renamed is followed to where it is now (its row is named and opened there, and is not answered as gone)
 * rather than marked gone.
 */
export async function checkFoundFiles(
  c: Pick<Controller, "mini" | "state"> & { folderTaken?: () => boolean },
  ids: unknown,
  gone: FoundGone,
  now: () => number = Date.now,
  heard: () => readonly HeardMove[] = () => [],
  follow?: GitFollow,
): Promise<{ gone: string[]; changed: boolean }> {
  const asked = Array.isArray(ids)
    ? [...new Set(ids.filter((x): x is string => typeof x === "string" && x.startsWith("found:") && x.length <= 200))].slice(0, MAX_FOUND_CHECK)
    : [];
  const byPath = new Map<string, string[]>();
  for (const id of asked) {
    const hit = foundFileOf(id, c.state.convs, c.state.runs, heard());
    if (!hit) continue;
    const list = byPath.get(hit.path);
    if (list) list.push(id); else byPath.set(hit.path, [id]);
  }
  const states = await Promise.all([...byPath.keys()].map(async (path) => [path, await fileState(c, path)] as const));
  let changed = false;
  const goneNow: { path: string; since: number }[] = [];
  for (const [path, state] of states) {
    // The chats may have changed while the host answered: a row must still name the same file.
    const rows = (byPath.get(path) ?? []).map((id) => foundFileOf(id, c.state.convs, c.state.runs, heard())).filter((h) => h?.path === path);
    if (!rows.length || state === null) continue;
    if (state === "gone") goneNow.push({ path, since: Math.min(...rows.map((h) => h?.run.startedAt ?? 0)) });
    else if (gone.delete(path)) changed = true;
  }
  if (goneNow.length) {
    // Round two hundred and forty-six: a gone file git records as renamed is followed to where it is now, not marked gone.
    const at = now();
    const moved = follow ? await follow(goneNow, at) : new Map<string, string>();
    for (const { path } of goneNow) {
      if (!moved.has(path)) gone.set(path, at);
      changed = true;
    }
  }
  const held = goneHeld(gone, c.state.runs, heard());
  const out = asked.filter((id) => {
    const hit = foundFileOf(id, c.state.convs, c.state.runs, heard());
    return !!hit && held.has(hit.path);
  });
  return { gone: out, changed };
}

/**
 * Kin, round two hundred and forty-six: follow files found gone that git records as renamed. Given the gone paths (each with
 * the start of the earliest run that lists it, `since`), answers the new path of each one followed, and keeps each such move,
 * made at `at`, so the rows name and open the file where it is now.
 */
export type GitFollow = (asks: readonly { path: string; since: number }[], at: number) => Promise<Map<string, string>>;

/**
 * Whether a run this view holds that may not share (`runMayShare`: Incognito, private, walled in a Room) did anything at or
 * after `since`: it may have made the move itself, and its new name stays in that run, so nothing is followed. Pure.
 */
export function privateSince(runs: Readonly<Record<string, FoundRun | undefined>> | undefined, since: number): boolean {
  for (const r of Object.values(runs ?? {})) if (r && !runMayShare(r) && lastDoneAt(r) >= since) return true;
  return false;
}

/**
 * Kin, round two hundred and forty-six: the `GitFollow` of one sidebar. Only for a file the host already says is gone, it asks
 * git once (`gitRenames`: the renames git has recorded in its index, read-only, with every doubt of the host check) and follows
 * a gone path git names as renamed from, only when the host says plainly that the new path is there (`fileState`), the
 * workspace is still the same, and no run that may not share did anything since the file's run started (`privateSince`). Each
 * move is kept in `moves` (memory only, with the person's renames' own bounds) and is followed like a rename the person made in
 * Files: it moves a file written before it, whichever run wrote it. Nothing is written, sent or opened; no path leaves the Agent.
 */
export function gitFollower(
  c: Pick<Controller, "mini" | "state"> & { folderTaken?: () => boolean },
  moves: KinMovesHeard,
  heard: () => readonly HeardMove[] = () => moves.of(c.mini.context?.workspace ?? ""),
): GitFollow {
  return async (asks, at) => {
    const out = new Map<string, string>();
    const workspace = c.mini.context?.workspace;
    if (!workspace) return out;
    const open = asks.filter((a) => !privateSince(c.state.runs, a.since));
    if (!open.length) return out;
    // Round two hundred and forty-nine: the gone paths go along, so a plain `mv` not yet staged is followed where git still
    // holds exactly the text the untracked file has (`gitRenames`' `exactMovesOf`), and since round two hundred and sixty-four
    // where git would guess a similar rename (a file moved and then edited, `plainMovesOf`).
    const renames = await gitRenames(c, open.map((a) => a.path));
    for (const { path, since } of open) {
      const to = renames?.get(path);
      if (!to || out.has(path)) continue;
      if ((await fileState(c, to)) !== "there") continue;
      if (c.mini.context?.workspace !== workspace || privateSince(c.state.runs, since)) continue;
      moves.add({ workspace, from: path, to, at });
      out.set(path, to);
    }
    // Round two hundred and seventy: a file followed to its new name (a rename the person made in Files, or one git recorded)
    // and then moved back, in the Terminal say, leaves git nothing to record, so it read as gone. A gone path git did not follow,
    // which one of the kept renames brought the file to (`movedBackOf`), is followed back to the name it had before that rename,
    // only when the host says plainly that it is there, the workspace is still the same and no run that may not share did
    // anything since. Kept like a git move (memory only), so the row names and opens the file there again.
    for (const { path, since } of open) {
      if (out.has(path)) continue;
      const back = movedBackOf(heard(), path, since, c.state.runs);
      if (!back || (await fileState(c, back)) !== "there") continue;
      if (c.mini.context?.workspace !== workspace || privateSince(c.state.runs, since)) continue;
      moves.add({ workspace, from: path, to: back, at });
      out.set(path, back);
    }
    return out;
  };
}

/**
 * Kin, round two hundred and seventy: the name a found file had before the newest kept rename that brought it to `path` (one
 * the person made in Files or one git recorded, `heard`, oldest first), made at or after `since` (when the file's run started):
 * that rename's `from`, or, for a folder renamed, the file's place under the folder's old name (`followRename` the other way).
 * Undefined when no such rename is kept, or when a run this view holds wrote a file at that old name after the rename (it may
 * be another file, so it is not taken for this one). A rename a run made itself is never undone here. Pure, tested.
 */
export function movedBackOf(heard: readonly HeardMove[], path: string, since: number, runs: Readonly<Record<string, FoundRun | undefined>> | undefined): string | undefined {
  if (workspacePath(path) !== path) return undefined;
  for (let i = heard.length - 1; i >= 0; i--) {
    const m = heard[i];
    if (!m || m.at < since) continue;
    const back = followRename(path, m.to, m.from);
    if (back === path) continue;
    if (workspacePath(back) !== back) return undefined;
    for (const r of Object.values(runs ?? {})) for (const f of r?.files ?? []) if (foundFilePath(f) === back && (f?.at ?? 0) > m.at) return undefined;
    return back;
  }
  return undefined;
}

/** Kin, round two hundred and seven: the action a found note's row offers, "Open in Notes". */
export const FOUND_OPEN_NOTE = "openNote";
/** Notes' app id (core/replay-note-look.ts `NOTES_APP_ID`). */
const NOTES_APP = "dev.mini.notes";

/**
 * The id of a note a run created in Mini's own Notes (`notes.create.v1`, a Notes id `n_…`, as Notes' `newId` makes it), or
 * undefined for any other record: a file written at a path, another app's thing, or a record with no such id.
 */
function foundNoteId(f: Pick<FileRecord, "action" | "app" | "id"> | undefined): string | undefined {
  if (f?.action !== "notes.create.v1" || f.app !== NOTES_APP) return undefined;
  return typeof f.id === "string" && /^n_[a-z0-9]{1,40}$/.test(f.id) ? f.id : undefined;
}

/** The Notes id of a step that changed a note (`notes.update.v1` that ran, not simulated), or undefined for any other step. */
function changedNoteId(step: FoundRun["steps"][number] | undefined): string | undefined {
  if (step?.kind !== "tool" || step.action !== "notes.update.v1" || step.simulated) return undefined;
  const id = noteOf(step);
  return id && /^n_[a-z0-9]{1,40}$/.test(id) ? id : undefined;
}

/**
 * Kin, round two hundred and ten: the notes a run changed in Notes, each once, by the first step that changed it, with the
 * title Notes answered (else the first line of the text written; `writtenSpotOf`), in the order the run changed them. A note
 * the run also created is left out (its file record lists it, as made), and so is one with no title to show. Only the step's
 * place in the run goes out (`u<n>`), never the note's id. Pure, tested.
 */
function changedNotes(run: Pick<FoundRun, "steps" | "files">): { at: number; title: string; note: string }[] {
  const seen = new Set((run.files ?? []).map((f) => foundNoteId(f)).filter((x): x is string => !!x));
  const out: { at: number; title: string; note: string }[] = [];
  (run.steps ?? []).forEach((step, at) => {
    const id = changedNoteId(step);
    if (!id || seen.has(id)) return;
    seen.add(id);
    const spot = writtenSpotOf("notes.update.v1", step.input, step.output);
    const title = spot?.app === "notes" ? spot.title?.trim() ?? "" : "";
    if (title) out.push({ at, title, note: id });
  });
  return out;
}

/**
 * The note a found row names (`found:<runId>:f<n>` for a note the run created, `found:<runId>:u<n>` for one it changed),
 * read back from the run, for `openFoundNote`: only while its chat, not archived, still lists that row (`listedSpot`: the
 * chat's newest run, held and allowed to share, and since round two hundred and thirteen the notes the chat's older runs
 * that this view holds made or changed), and only for a note a run created or changed in Notes. Undefined for a file, a
 * page, a row no longer listed or any other row. Pure, tested.
 */
export function foundNoteOf(id: string, convs: readonly Pick<ConversationSummary, "id" | "archived" | "lastRunId">[], runs: Readonly<Record<string, FoundRun | undefined>> | undefined, heard: readonly HeardMove[] = []): { note: string; chat: string } | undefined {
  if (!/:[fu]\d{1,4}$/.test(id)) return undefined;
  const hit = listedSpot(id, convs, runs, heard);
  return hit && hit.spot.opens === "note" && hit.spot.note ? { note: hit.spot.note, chat: hit.chat } : undefined;
}

/**
 * Kin, round two hundred and seven: the person pressed "Open … in Notes" on a found note's row. Open Notes' own main view on
 * that note (`{ noteId }`, the route Stain's Open note already takes, ui/stainSpot.ts), so it needs no permission; Notes says
 * itself when the note is in Trash or gone. Answers `{ done: false }` when the row no longer names a note the run made, or the
 * shell would not open it.
 */
export function openFoundNote(c: Pick<Controller, "mini" | "state">, id: string, heard: readonly HeardMove[] = []): { done: boolean } {
  const hit = foundNoteOf(id, c.state.convs, c.state.runs, heard);
  if (!hit) return { done: false };
  const run = c.state.runs?.[runOfFound(id) ?? ""], context = placeToName(run && runPlace(run), c.mini.context);
  try {
    c.mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: hit.note }, ...(context ? { context } : {}) } as never);
    return { done: true };
  } catch {
    return { done: false };
  }
}

/**
 * Kin: the chat's own sidebar row as where something opened from it came from (a file the person opens in the Editor), or
 * undefined. An archived chat has no row; a chat whose run (the one shown, else its newest) may not share names nothing
 * outside it (`runMayShare`: walled in a Room, private or Incognito). Ids only. Pure, tested.
 */
export function chatKinFrom(
  conv: Pick<ConversationSummary, "id" | "archived" | "lastRunId"> | undefined,
  runs?: Readonly<Record<string, FoundRun | undefined>>,
  shown?: FoundRun,
): string | undefined {
  if (!conv?.id || conv.archived) return undefined;
  if (shown && shown.conversationId !== conv.id) return undefined;
  const run = shown ?? (conv.lastRunId ? runs?.[conv.lastRunId] : undefined);
  return run && !runMayShare(run) ? undefined : conv.id;
}

/** The chats' rows with each chat's found rows after it (and after its live run row), at most `MAX_FOUND_ALL` in all. */
export function withFound(entries: readonly SidebarEntry[], convs: readonly ConversationSummary[], runs: Readonly<Record<string, FoundRun | undefined>> | undefined, gone?: ReadonlyMap<string, number>, heard: readonly HeardMove[] = []): SidebarEntry[] {
  if (!runs) return [...entries];
  // Round two hundred and thirty-one: the files a press found gone, while no run here (round two hundred and thirty-seven: nor
  // a rename the person made in Files) did anything since.
  const held = goneHeld(gone, runs, heard);
  const byId = new Map(convs.map((c) => [c.id, c] as const));
  // Rounds two hundred and thirteen and sixteen: each chat's runs this view holds, for what its older runs wrote and cited.
  const byChat = new Map<string, FoundRun[]>();
  // Round two hundred and forty: a sub-agent's run under its root chat, for what it wrote.
  for (const r of Object.values(runs)) {
    const chatId = r ? chatOfRun(r) : undefined;
    if (!r || !chatId || !byId.has(chatId)) continue;
    const list = byChat.get(chatId);
    if (list) list.push(r); else byChat.set(chatId, [r]);
  }
  const out: SidebarEntry[] = [];
  let left = MAX_FOUND_ALL;
  const flush = (chatId: string | undefined) => {
    const c = chatId ? byId.get(chatId) : undefined;
    if (!c?.lastRunId || left <= 0) return;
    const found = foundEntries(c, runs[c.lastRunId], byChat.get(c.id), held, heard).slice(0, left);
    left -= found.length;
    out.push(...found);
  };
  let open: string | undefined;
  for (const e of entries) {
    if (e.kind === "chat") { flush(open); open = e.id; }
    out.push(e);
  }
  flush(open);
  return out;
}

/** The run a found row came from (`found:<runId>:<n>`), or undefined for any other row. */
export const runOfFound = (id: string): string | undefined => (id.startsWith("found:") && id.lastIndexOf(":") > 6 ? id.slice(6, id.lastIndexOf(":")) : undefined);

/** Post to the shell (the frame's parent), as Notes posts its marks; nothing when the shell is gone. */
const postToShell: PostMarks = (msg) => { try { window.parent?.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

/**
 * Gravity (labs): the shell's word on the lab, and where the marks go (tests give their own). Kin, round two hundred and
 * thirty-seven: the renames the person made in Files that Mini's window told this view (`kinMoves`, ./kinMovedHeard.ts).
 */
export interface SidebarMarks { lab?: GravityWord; post?: PostMarks; kinMoves?: KinMovesHeard }

/**
 * Whether chat `id` is there to open, asked before `sidebar.activate` opens it (round two hundred and sixty-one). A chat whose
 * deletion has finished is gone, even while this view still lists it (another view deleted it); one this view lists is there
 * otherwise (a deletion that stopped part way leaves it listed, to be deleted again); one it does not list is there only with
 * a stored record and no deletion begun. Null when storage could not be read, so the press opens the chat as before rather
 * than calling it gone on a failed read. Reads ids only.
 */
export async function chatThere(c: Pick<Controller, "state" | "store">, id: string): Promise<boolean | null> {
  const listed = c.state.convs.some((x) => x.id === id);
  try {
    const deletion = await c.store.deletionState(id);
    if (deletion === "done") return false;
    if (listed) return true;
    if (deletion === "pending") return false;
    return (await c.store.getConversation(id)) !== undefined;
  } catch {
    return null;
  }
}

/**
 * Keep the sidebar in step with the controller (debounced, only when something changed). Returns the stop function.
 * With Gravity on (`marks.lab`), also tell the shell how far through each pinned chat its kept spots are (core/placeMarks.ts).
 */
export function publishSidebar(mini: Mini, c: Controller, marks: SidebarMarks = {}): () => void {
  if (!mini.sidebar) return () => {};
  let lastIds: string[] | null = null;
  let lastById = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const schedule = () => { if (stopped) return; if (timer !== undefined) return; timer = setTimeout(() => { timer = undefined; push(); }, 16); };
  // Pins as places: the kept spots (this device only) and, for a pinned chat not open here, whether its kept message is
  // still in it, read once per change of the chat or the spot. Only the state goes in the row, never the spot.
  // More places in one chat are named from where they are in it ("the reply to message 3"), from the items' ids and kinds
  // only, never their words; for a chat not open, from the same one read of the stored chat.
  const places = placesFor(c);
  const checked = new Map<string, { key: string; items: ItemRef[] | null }>();
  /** The pinned chat's items (ids and kinds), or null while they are being read (or could not be). */
  const itemsOf = (cv: ConversationSummary): ItemRef[] | null => {
    const open = c.state.conv?.id === cv.id ? c.state.conv : undefined;
    if (open) return itemRefs(open.items);
    const key = `${cv.updatedAt}`;
    const hit = checked.get(cv.id);
    if (hit?.key === key) return hit.items;
    checked.set(cv.id, { key, items: hit?.items ?? null });
    const store = (c as { store?: Pick<Controller["store"], "getConversation"> }).store;
    store?.getConversation(cv.id).then((full) => {
      if (checked.get(cv.id)?.key !== key) return;
      checked.set(cv.id, { key, items: full ? itemRefs(full.items) : null });
      schedule();
    }, () => undefined);
    return hit?.items ?? null;
  };
  const placeOf = (cv: ConversationSummary): PlaceState => {
    const spot = cv.pinned ? spotOf(places.places, cv.id) : undefined;
    if (!spot) return null;
    return placeStateOf(itemsOf(cv)?.map((i) => i.id) ?? null, spot);
  };
  const moreRows = (cv: ConversationSummary): MorePlaceRow[] => {
    const more = cv.pinned ? moreOf(places.places, cv.id) : [];
    return more.length ? morePlaceRows(cv.title, itemsOf(cv), more) : [];
  };
  // Gravity, Pins as places: how far through each pinned chat with a row its kept spots are, told to the shell only while the
  // lab is on, and only when they change. From the same one read of each chat's items as its row's state.
  const teller = marksTeller(marks.lab ?? gravityLab, marks.post ?? postToShell);
  let listed = 0;
  // Kin, round two hundred and thirty-one: the files a press found gone (`openFoundFile`), in memory only, for this sidebar.
  const gone: FoundGone = new Map();
  // Kin, round two hundred and thirty-seven: the person's renames in Files heard in this view's workspace, in memory only.
  // Round two hundred and forty-six: and the renames git recorded for files found gone (`gitFollower`), in memory only too.
  const gitMoves = new KinMovesHeard();
  const heardNow = (): HeardMove[] => {
    const workspace = mini.context?.workspace ?? "";
    const git = gitMoves.of(workspace);
    const person = marks.kinMoves?.of(workspace) ?? [];
    return git.length ? [...person, ...git].sort((a, b) => a.at - b.at) : person;
  };
  // Round two hundred and seventy: the follower reads every kept rename, so a file moved back is followed back.
  const follow = gitFollower(c, gitMoves, heardNow);
  const resetSent = () => { lastIds = null; lastById = new Map(); };
  const push = () => {
    const s = c.state;
    // A workspace switch empties the list first: the host's storage is per workspace, so read its spots again.
    if (!s.convs.length && listed) { checked.clear(); gone.clear(); resetSent(); void places.load(true); }
    listed = s.convs.length;
    const shown = shownChats(s.convs);
    const byId = new Map(shown.map((cv) => [cv.id, cv]));
    teller.set(chatMarks(shown, places.places, (id) => {
      const cv = byId.get(id);
      return cv ? itemsOf(cv)?.map((i) => i.id) ?? null : null;
    }));
    const entries = withFound(chatEntries(s.convs, s.conv?.id, c.runningConversations(), placeOf, s.runs, moreRows), s.convs, s.runs, gone, heardNow());
    const nextById = new Map<string, string>();
    const nextIds: string[] = new Array(entries.length);
    const changed: SidebarEntry[] = [];
    let index = 0;
    for (const e of entries) {
      const serialized = JSON.stringify(e);
      nextIds[index++] = e.id;
      nextById.set(e.id, serialized);
      if (lastById.get(e.id) !== serialized) changed.push(e);
    }
    const removed: string[] = [];
    if (lastIds) {
      for (const id of lastIds) {
        if (!nextById.has(id)) removed.push(id);
      }
    }
    const sameOrder = lastIds !== null && lastIds.length === nextIds.length && lastIds.every((id, i) => id === nextIds[i]);
    if (sameOrder && !changed.length) return;
    const prevIds = lastIds;
    lastIds = nextIds;
    lastById = nextById;
    const onErr = (e: unknown) => { resetSent(); console.warn("[agent] could not update the sidebar", e); };
    if (prevIds && sameOrder && changed.length && mini.sidebar?.upsert) {
      mini.sidebar.upsert(changed).catch(onErr);
    } else if (prevIds && !changed.length && removed.length && mini.sidebar?.remove) {
      mini.sidebar.remove(removed).catch(onErr);
    } else {
      mini.sidebar.set(entries).catch(onErr);
    }
  };
  const unsub = c.subscribe(schedule);
  const unPlaces = places.subscribe(schedule);
  // A rename the person made in Files: the found rows name and open the file where it is now.
  const unHeard = marks.kinMoves?.subscribe(schedule) ?? (() => {});
  void places.load();
  const offs = [
    mini.sidebar.on("activate", async ({ id }) => {
      // A run's row or a row it found opens the run's chat.
      const runId = id.startsWith("run:") ? id.slice(4) : runOfFound(id);
      // Round two hundred and forty: a row a sub-agent wrote opens the chat it worked for, not its own sub-task.
      const held = runId ? c.state.runs?.[runId] : undefined;
      const conv = runId ? c.state.convs.find((x) => x.lastRunId === runId)?.id ?? (held ? chatOfRun(held) : undefined) : id;
      if (!conv) return { opened: false };
      // Round two hundred and sixty-one: a chat that is gone (deleted here or in another view) is said to be gone, so the
      // shell's Kin can say "… is no longer in the Agent". Asked before opening, never read from `open`'s own result, which
      // is also false when the person moved to another chat meanwhile.
      if ((await chatThere(c, conv)) === false) return { opened: false };
      await c.open(conv);
      // The chat that is open behind Tasks, Shared chats or another page: the row asked for the chat, so the page goes.
      if (c.state.conv?.id === conv) c.leavePage?.();
      return { opened: true };
    }),
    mini.sidebar.on("action", async (args) => {
      const { id, action } = args;
      if (id.startsWith("found:")) {
        // Round two hundred and forty-three: the shell asks, as Kin offers a chat's found files, whether they are still there.
        if (action === FOUND_CHECK_FILES) {
          const checked = await checkFoundFiles(c, (args as { ids?: unknown }).ids, gone, Date.now, heardNow, follow);
          // A file found gone, or there again: publish the rows again so its row stops offering it (or offers it again).
          if (checked.changed) schedule();
          return { done: true, gone: checked.gone };
        }
        if (action !== FOUND_OPEN_FILE) return action === FOUND_OPEN_NOTE ? openFoundNote(c, id, heardNow()) : { done: false };
        const answer = await openFoundFile(c, id, gone, Date.now, heardNow, follow);
        // A file found gone, or found there again: publish the rows again so its row stops offering it (or offers it again).
        schedule();
        return answer;
      }
      const chat = !id.startsWith("run:");
      // A pinned chat's place actions (CONTRACT § 3.4), each the person's press: they only keep a spot or move the view.
      if (chat && action === "place") return goBack(c, id);
      // More places in one chat (core/place.ts): another place's way back, keeping one, forgetting one and its Undo.
      const moreId = chat ? /^place:([a-z0-9]{1,40})$/i.exec(action)?.[1] : undefined;
      if (moreId) {
        const r = await goBack(c, id, moreId);
        if (r.found === "none") { try { c.mini.ui.toast("This place is no longer kept in this chat."); } catch { /* outside the shell */ } }
        return r;
      }
      if (chat && action === "addPlace") {
        const { placeId, name } = await keepMore(c, id);
        try { c.mini.ui.toast(`Mini will bring you back here too, as ${name}`); } catch { /* outside the shell */ }
        return { done: true, placeId };
      }
      const forgetId = chat ? /^(?:movedPlace|forgetPlace):([a-z0-9]{1,40})$/i.exec(action)?.[1] : undefined;
      if (forgetId) { await forgetMore(c, id, forgetId); return { done: true }; }
      const restoreId = chat ? /^restorePlace:([a-z0-9]{1,40})$/i.exec(action)?.[1] : undefined;
      if (restoreId) { await restoreMore(c, id, restoreId); return { done: true }; }
      if (chat && action === UNDO_PLACE) {
        const title = await undoUnpin(c, id);
        try { c.mini.ui.toast(`Pinned ${title} to the sidebar again`); } catch { /* outside the shell */ }
        return { done: true };
      }
      // Unpin from Mini's sidebar gives the place up for a minute: the answer names Undo, so Mini can offer it (Gravity on).
      if (chat && action === "unpin") {
        const was = !!c.state.convs.find((x) => x.id === id)?.pinned;
        await pinChat(c, id, false);
        return was ? { done: true, undo: UNDO_PLACE } : { done: true };
      }
      if (chat && action === "spot") {
        await keepSpot(c, id);
        const title = c.state.convs.find((x) => x.id === id)?.title || "this chat";
        try { c.mini.ui.toast(`Mini will bring you back to this message in ${title}`); } catch { /* outside the shell */ }
        return { done: true };
      }
      if (chat && action === "forgetSpot") { await forgetSpot(c, id); return { done: true }; }
      if (action === "pin" && chat) await pinChat(c, id, !c.state.convs.find((x) => x.id === id)?.pinned);
      else if (action === "archive" && !id.startsWith("run:")) await c.archive(id, true);
      else if (action === "stop" && id.startsWith("run:")) await c.requestStop(id.slice(4));
      else if (action === "resume" && id.startsWith("run:")) void c.resumeInterrupted(id.slice(4));
      else if (action === "discard" && id.startsWith("run:")) await c.discardInterrupted(id.slice(4));
      else return { done: false };
      return { done: true };
    }),
  ];
  push();
  return () => { stopped = true; unsub(); unPlaces(); unHeard(); teller.stop(); clearTimeout(timer); offs.forEach((f) => { f(); }); };
}
