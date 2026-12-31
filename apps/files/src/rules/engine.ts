// Folder rules (Labs): the part that acts, in the worker. It moves, copies and marks with Files' own actions, so nothing is ever replaced (a
// taken name gets a number), marks and bookmarks go along, and no rule can delete. What keeps it safe:
//  - Only files that came in after the folder got its rules. What was there is noted first (`Seen.known`), and stays until the person asks.
//  - A file has to stand still for a few seconds, and an empty one for a minute, before a rule touches it.
//  - Whatever a rule puts somewhere is noted there as known before it goes, so no other rule takes it further and two folders can't pass a
//    file back and forth. What the person puts back stays too.
//  - One run at a time in a workspace, whoever starts it, and each step is written in the record before it is made.
//  - A rule that fails three times one after the other rests, and says why.
import type { WorkerCtx } from "@mini/sdk/worker";
import { nextFreeName } from "../core";
import { FLAGS_KEY, markKey } from "../flags/model";
import { joinPath, parentPath, pathSafety } from "../policy";
import { NAME_USED, tidyRefusal } from "../tidy";
import { fold } from "../tidy/plan";
import { coded, why as whyWords } from "../tidyActions";
import type { FilesUndo } from "../undo";
import {
  arriving, inTrash, isPaused, LOCK_KEY, MAX_FAILS, mayAct, planFor, plural, readRules, readRun, readStates, ruleWords, RULES_KEY, RULES_LAB, RUN_PREFIX, RUNS_KEPT, RUNS_KEPT_MS, runWords, SEEN_PREFIX, seenKey, STATE_KEY, storedRules,
  type Entry, type Rule, type Run, type Seen, type States, type Step,
} from "./model";

interface Wire { name: string; kind: string; size: number; mtime?: number | null }
export interface RulesHost {
  list(ctx: WorkerCtx, path: string): Promise<Wire[]>;
  stat(ctx: WorkerCtx, path: string): Promise<{ exists?: boolean; kind?: string; size?: number; mtime?: number | null }>;
  hostPath(path: string): string;
  retrack(ctx: WorkerCtx, moved: (path: string) => string): Promise<boolean>;
  isConflict(error: unknown): boolean;
  /** Files' own actions. */
  move(ctx: WorkerCtx, input: { path: string; to: string; name?: string; makeFolder?: boolean }): Promise<{ path: string }>;
  copy(ctx: WorkerCtx, input: { path: string; to: string }): Promise<{ path: string }>;
  trash(ctx: WorkerCtx, input: { path: string }): Promise<unknown>;
  kv: { get<T>(ctx: WorkerCtx, key: string): Promise<T | null>; set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>; remove(ctx: WorkerCtx, key: string): Promise<unknown>; keys(ctx: WorkerCtx, prefix: string): Promise<string[]> };
}
export interface RulesInput {
  /** Only this folder. Left out: every folder with rules. */
  folder?: string;
  /** Files with edits that are not saved: they wait. */
  hold?: string[];
  /** Also the files that are there now, by name, as the person saw them in the preview. */
  here?: { names: string[]; /** Only this rule, on or not. */ rule?: string };
  /** Go on with this run, so that one Undo takes all of it back. */
  run?: string;
}
export interface RulesRan { runs: string[]; done: number; stayed: number; moved: { from: string; to: string }[]; /** Look again after so long: something is still arriving. */ again?: number; /** Names of `here` that did not fit in this call. */ more?: string[]; busy?: true; text: string; undo?: FilesUndo }
export interface RulesUndone { back: number; left: { name: string; reason: string }[]; moved: { from: string; to: string }[]; folder: string; text: string }
export type RulesActions = {
  "files.rules.run.v1": { input: RulesInput | undefined; output: RulesRan };
  "files.rules.undo.v1": { input: { id: string }; output: RulesUndone };
};

/** Unchanged for so long, a file has arrived. An empty one may be a place a download keeps for itself. */
export const SETTLE_MS = 3000, EMPTY_MS = 60_000;
const LOCK_MS = 90_000, RETRY_MS = 60_000, MOST = 120, SEEN_BYTES = 900_000, ONCE_MS = 20_000;
const secOf = (mtime: number | null | undefined) => typeof mtime === "number" ? Math.floor(mtime / 1000) : 0;
const RUN_ID = /^rules_[0-9a-f-]{36}$/;
const text = (e: unknown) => { const said = whyWords(e); return /[.!?]$/.test(said) ? said : `${said}.`; };

export function rulesActions(host: RulesHost) {
  const { kv } = host;
  const swap = async (ctx: WorkerCtx, key: string, was: unknown, next: unknown) => (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", {
    key, expected: was === null || was === undefined ? { present: false } : { present: true, value: was }, replacement: next === undefined ? { present: false } : { present: true, value: next },
  }))?.swapped === true;

  async function locked<T>(ctx: WorkerCtx, work: () => Promise<T>): Promise<T | undefined> {
    const mine = { id: crypto.randomUUID(), until: Date.now() + LOCK_MS }, held = await kv.get<{ until?: number }>(ctx, LOCK_KEY);
    if (held && (held.until ?? 0) > Date.now()) return undefined;
    if (!await swap(ctx, LOCK_KEY, held, mine)) return undefined;
    try { return await work(); } finally { await swap(ctx, LOCK_KEY, mine, undefined).catch(() => false); }
  }
  const readSeen = async (ctx: WorkerCtx, folder: string): Promise<Seen | undefined> => {
    const s = await kv.get<Seen>(ctx, seenKey(folder));
    return s?.v === 1 && s.folder === folder && Array.isArray(s.known) && s.wait && typeof s.wait === "object" ? { ...s, went: Array.isArray(s.went) ? s.went : [] } : undefined;
  };
  const saveSeen = (ctx: WorkerCtx, seen: Seen) => kv.set(ctx, seenKey(seen.folder), seen);
  /** These names are known in that folder, where it has rules, before a rule puts them there. */
  const knownIn = async (ctx: WorkerCtx, folder: string, name: string, open: Map<string, Seen>) => {
    const seen = open.get(folder) ?? await readSeen(ctx, folder);
    if (!seen || seen.known.includes(name)) return;
    seen.known.push(name); delete seen.wait[name];
    await saveSeen(ctx, seen);
  };

  /** The last step a run was at may have been made, though it could not say so. */
  async function act(ctx: WorkerCtx, folder: string, name: string, step: Step, entry: Entry, open: Map<string, Seen>): Promise<{ name: string; left?: string }> {
    const { act } = step.rule, from = joinPath(folder, name);
    if (act.do === "mark") {
      if (ctx.settings?.[FLAGS_KEY] !== true) throw new Error("Marks are off in Labs.");
      const key = markKey(from), at = Date.now(), now = await host.stat(ctx, from);
      if (!now.exists) throw new Error("It is no longer there.");
      // A mark the person gave stays.
      if (await swap(ctx, key, null, { path: from, kind: "file", mark: act.mark, at, size: now.size ?? 0 })) { entry.did = "marked"; entry.mark = act.mark; entry.markAt = at; }
      return { name };
    }
    if (act.do === "rename") {
      const out = await host.move(ctx, { path: from, to: folder, name: step.name ?? name });
      entry.did = "renamed"; entry.to = out.path;
      return { name: out.path.slice(out.path.lastIndexOf("/") + 1) };
    }
    const to = step.to ?? act.to;
    if (inTrash(to)) throw new Error("The folder it goes to is in Trash.");
    if (pathSafety(to).blocked) throw new Error("Files keeps the folder it goes to closed.");
    // The folders that are not there yet, so an Undo can take the empty ones away again.
    const missing: string[] = [];
    for (let at = to; at; at = parentPath(at)) {
      const there = await host.stat(ctx, at);
      if (there.exists) { if (there.kind !== "dir") throw new Error(`“${at}” is not a folder, so nothing can go in it.`); break; }
      missing.unshift(at);
    }
    const free = missing.length ? name : nextFreeName(name, (await host.list(ctx, to)).map((e) => e.name));
    await knownIn(ctx, to, free, open);
    if (missing.length) entry.made = missing;
    if (act.do === "move") {
      const out = await host.move(ctx, { path: from, to, makeFolder: true });
      entry.did = "moved"; entry.to = out.path;
      await knownIn(ctx, parentPath(out.path), out.path.slice(out.path.lastIndexOf("/") + 1), open);
      return { name, left: out.path };
    }
    for (const at of missing) await ctx.cap("host.fs", "mkdir", { path: host.hostPath(at), recursive: false });
    const out = await host.copy(ctx, { path: from, to }), made = await host.stat(ctx, out.path);
    entry.did = "copied"; entry.to = out.path; entry.size = made.size; entry.mtime = made.mtime ?? undefined;
    await knownIn(ctx, parentPath(out.path), out.path.slice(out.path.lastIndexOf("/") + 1), open);
    return { name };
  }

  async function runFolder(ctx: WorkerCtx, folder: string, all: readonly Rule[], states: States, input: RulesInput, until: number, open: Map<string, Seen>, out: RulesRan): Promise<void> {
    if (inTrash(folder) || pathSafety(folder).blocked) return;
    const here = input.here, only = here?.rule, rules = all.filter((r) => r.folder === folder && (only ? r.id === only : r.on));
    if (!rules.length && !here) return;
    let listing: Wire[];
    // A folder that is not there, or can't be read now, is no fault of a rule.
    try { listing = await host.list(ctx, folder); } catch { return; }
    const above: string[] = [];
    for (let at = folder; at;) { at = parentPath(at); above.push(at); }
    const over = await Promise.all(above.map(async (path) => ({ path, names: (await host.list(ctx, path).catch(() => [])).map((e) => e.name) })));
    const refusal = tidyRefusal(folder, listing.map((e) => ({ ...e, path: joinPath(folder, e.name), hidden: e.name.startsWith("."), blocked: false })), over);
    if (refusal) { for (const rule of rules) if (!isPaused(rule, states)) states[rule.id] = { ...states[rule.id], fails: MAX_FAILS, pausedAt: Date.now(), why: refusal }; return; }

    const now = Date.now(), files = listing.filter((e) => e.kind === "file"), names = new Set(listing.map((e) => e.name));
    let seen = open.get(folder) ?? await readSeen(ctx, folder);
    const watched = all.some((r) => r.folder === folder && r.on);
    if (!seen && watched) {
      seen = { v: 1, folder, at: now, known: files.map((e) => e.name), wait: {}, went: [] };
      if (JSON.stringify(seen).length > SEEN_BYTES) { for (const rule of rules) states[rule.id] = { ...states[rule.id], fails: MAX_FAILS, pausedAt: now, why: "This folder holds more files than rules can keep track of." }; return; }
      await saveSeen(ctx, seen);
    }
    if (seen) open.set(folder, seen);
    const mine: Seen = seen ?? { v: 1, folder, at: now, known: files.map((e) => e.name), wait: {}, went: [] }, before = JSON.stringify(mine);
    const save = async () => { if (seen) await saveSeen(ctx, mine); };
    const known = new Set(mine.known.filter((name) => names.has(name))), asked = new Set(here?.names ?? []), hold = new Set(input.hold ?? []);
    for (const name of Object.keys(mine.wait)) if (!names.has(name)) delete mine.wait[name];
    mine.known = [...known];
    const know = (name: string) => { known.add(name); mine.known = [...known]; delete mine.wait[name]; };
    const again = (ms: number) => { out.again = Math.min(out.again ?? Number.POSITIVE_INFINITY, Math.max(500, ms)); };

    let run: Run | undefined = input.run && here ? readRun(await kv.get(ctx, RUN_PREFIX + input.run)) : undefined;
    if (run && run.folder !== folder) run = undefined;
    const record = async () => { if (run) await kv.set(ctx, RUN_PREFIX + run.id, run); };
    let acted = 0;
    for (const file of files) {
      const { name } = file, byHand = asked.has(name);
      if (here ? !byHand : known.has(name)) continue;
      if (!mayAct({ ...file }, folder)) { if (!here && !/\.(crdownload|part|partial|download|tmp)$/i.test(name)) know(name); continue; }
      const sec = secOf(file.mtime);
      if (!here && mine.went.some(([n, size, s]) => n === name && size === file.size && s === sec)) { know(name); continue; }
      const waiting = mine.wait[name], same = !!waiting && waiting.size === file.size && waiting.sec === sec;
      if (hold.has(joinPath(folder, name)) || arriving(name, names)) { if (!here) { mine.wait[name] = { ...(waiting ?? {}), size: file.size, sec, since: now }; again(SETTLE_MS); } continue; }
      if (!here) {
        if (!same) { mine.wait[name] = { size: file.size, sec, since: now, ...(waiting?.done ? { done: waiting.done } : {}) }; again(file.size ? SETTLE_MS : EMPTY_MS); continue; }
        const need = (file.size ? SETTLE_MS : EMPTY_MS) - (now - waiting.since);
        if (need > 0) { again(need); continue; }
        if ((waiting.next ?? 0) > now) { again((waiting.next ?? 0) - now); continue; }
      }
      if (acted >= MOST || Date.now() > until) { if (here) out.more = [...out.more ?? [], name]; else again(500); continue; }
      const done = [...(here ? [] : waiting?.done ?? [])], ids = here ? {} : states;
      const plan = planFor(rules, file, folder, now, { states: ids, done });
      let at = name, failed = false, gone = false;
      for (const step of plan.steps) {
        const rule = step.rule, entry: Entry = { rule: rule.id, say: ruleWords(rule), why: step.why, name: at, from: joinPath(folder, at), begun: true };
        run ??= { id: input.run && RUN_ID.test(input.run) ? input.run : `rules_${crypto.randomUUID()}`, at: now, folder, ...(here ? { asked: true as const } : {}), entries: [] };
        run.entries.push(entry);
        acted++;
        if (rule.act.do === "move") mine.went = [...mine.went.filter(([n]) => n !== at), [at, file.size, sec] as [string, number, number]].slice(-300);
        // A new name is known before it is there, so a stop in between leaves nothing to do twice.
        if (rule.act.do === "rename" && step.name) mine.wait[step.name] = { size: file.size, sec, since: now, done: [...done, rule.id] };
        await Promise.all([record(), save()]);
        const state = states[rule.id] ?? { fails: 0 };
        try {
          const went = await act(ctx, folder, at, step, entry, open);
          delete entry.begun;
          // Marked already: nothing was done, and nothing is said.
          if (!entry.did) run.entries.pop(); else { out.done++; states[rule.id] = { did: (state.did ?? 0) + 1, last: now, fails: 0, ...(isPaused(rule, states) ? { pausedAt: state.pausedAt, why: state.why } : {}) }; }
          done.push(rule.id);
          if (step.name && went.name !== step.name) delete mine.wait[step.name];
          if (went.name !== at) { out.moved.push({ from: joinPath(folder, at), to: joinPath(folder, went.name) }); known.delete(at); delete mine.wait[at]; at = went.name; }
          if (went.left) { out.moved.push({ from: joinPath(folder, at), to: went.left }); gone = true; }
        } catch (error) {
          delete entry.begun;
          entry.error = text(error);
          out.stayed++;
          failed = true;
          if (rule.act.do === "move") mine.went = mine.went.filter(([n]) => n !== at);
          if (step.name) delete mine.wait[step.name];
          const fails = state.fails + 1;
          states[rule.id] = { ...state, fails, last: now, ...(fails >= MAX_FAILS && !isPaused(rule, states) ? { pausedAt: Date.now(), why: entry.error } : {}) };
        }
        await kv.set(ctx, STATE_KEY, { v: 1, rules: states });
        if (failed) break;
      }
      if (gone) { known.delete(at); mine.known = [...known]; delete mine.wait[at]; }
      else if (failed && !here) { const tries = (waiting?.tries ?? 0) + 1; mine.wait[at] = { size: file.size, sec, since: now - EMPTY_MS, tries, next: now + RETRY_MS * tries, done }; again(RETRY_MS * tries); }
      else if (plan.stay && !here) mine.wait[at] = { size: file.size, sec, since: waiting?.since ?? now, done };
      else know(at);
      if (plan.steps.length) await Promise.all([record(), save()]);
    }
    if (seen && JSON.stringify(mine) !== before) await save();
    if (run && !run.entries.length) await kv.remove(ctx, RUN_PREFIX + run.id);
    if (run?.entries.length) { await record(); if (!out.runs.includes(run.id)) out.runs.push(run.id); }
  }

  const prune = async (ctx: WorkerCtx) => {
    const rows = (await Promise.all((await kv.keys(ctx, RUN_PREFIX)).map(async (key) => ({ key, at: readRun(await kv.get(ctx, key))?.at ?? 0 })))).sort((a, b) => b.at - a.at);
    for (const [i, row] of rows.entries()) if (i >= RUNS_KEPT || Date.now() - row.at > RUNS_KEPT_MS) await kv.remove(ctx, row.key);
  };

  return {
    /** What comes back to `path` is not new there: a rule that took it away does not take it again (history/). */
    known: (ctx: WorkerCtx, path: string) => knownIn(ctx, parentPath(path), path.slice(path.lastIndexOf("/") + 1), new Map()),
    actions: {
      async "files.rules.run.v1"(input: RulesInput | undefined, ctx: WorkerCtx): Promise<RulesRan> {
        const out: RulesRan = { runs: [], done: 0, stayed: 0, moved: [], text: "" };
        if (ctx.settings?.[RULES_LAB] !== true) return { ...out, text: "Folder rules are off in Labs." };
        const ask = input ?? {};
        if (ask.folder !== undefined && typeof ask.folder !== "string") throw coded("invalid_input", '"folder" must be a folder in the workspace.');
        if (ask.here && (ask.folder === undefined || !Array.isArray(ask.here.names))) throw coded("invalid_input", '"here" needs the folder and the names of the files.');
        const raw = await kv.get(ctx, RULES_KEY), rules = readRules(raw);
        if (!rules.length) return { ...out, text: "No folder has rules yet." };
        const ran = await locked(ctx, async () => {
          const states = structuredClone(readStates(await kv.get(ctx, STATE_KEY))), was = JSON.stringify(states), open = new Map<string, Seen>(), until = Math.min(Date.now() + ONCE_MS, (ctx.deadlineAt ?? Number.POSITIVE_INFINITY) - 4000);
          const folders = ask.folder !== undefined ? [ask.folder] : [...new Set(rules.filter((r) => r.on).map((r) => r.folder))];
          for (const folder of folders) await runFolder(ctx, folder, rules, states, ask, until, open, out);
          // A folder whose last rule was turned off begins anew when one is turned on.
          if (ask.folder === undefined || !rules.some((r) => r.on && r.folder === ask.folder)) {
            const keep = new Set(rules.filter((r) => r.on).map((r) => seenKey(r.folder)));
            for (const key of await kv.keys(ctx, SEEN_PREFIX)) if (!keep.has(key)) await kv.remove(ctx, key);
          }
          for (const id of Object.keys(states)) if (!rules.some((r) => r.id === id)) delete states[id];
          if (JSON.stringify(states) !== was) await kv.set(ctx, STATE_KEY, { v: 1, rules: states });
          if (out.runs.length) await prune(ctx);
          return true;
        });
        if (!ran) return { ...out, busy: true, again: 1500, text: "Files is at work on another run." };
        const [one] = out.runs, run = one ? readRun(await kv.get(ctx, RUN_PREFIX + one)) : undefined;
        return { ...out, text: run ? `${runWords(run)}.` : "Nothing to do.", ...(one && out.runs.length === 1 && out.done ? { undo: { action: "files.rules.undo.v1", input: { id: one }, title: "Undo what the folder rules did" } } : {}) };
      },

      async "files.rules.undo.v1"(input: { id: string }, ctx: WorkerCtx): Promise<RulesUndone> {
        const gone = () => coded("not_found", `This can no longer be undone. Files keeps what the rules did for 30 days, the newest ${RUNS_KEPT} runs.`);
        if (typeof input?.id !== "string" || !RUN_ID.test(input.id)) throw gone();
        const out = await locked(ctx, async (): Promise<RulesUndone> => {
          const key = RUN_PREFIX + input.id, run = readRun(await kv.get(ctx, key));
          if (!run || Date.now() - run.at > RUNS_KEPT_MS) throw gone();
          const back: RulesUndone = { back: 0, left: [], moved: [], folder: run.folder, text: "" }, made = new Set<string>(), open = new Map<string, Seen>();
          for (const entry of [...run.entries].reverse()) {
            // One that is back already: the folder made for it waited for the others.
            if (entry.undone) for (const at of entry.made ?? []) made.add(at);
            if (!entry.did || entry.undone) continue;
            const stay = (reason: string) => { back.left.push({ name: entry.name, reason }); };
            const ok = async () => { entry.undone = true; back.back++; for (const at of entry.made ?? []) made.add(at); await kv.set(ctx, key, run); };
            if (entry.did === "marked") {
              const at = markKey(entry.from), held = await kv.get<{ mark?: string; at?: number }>(ctx, at);
              if (held && held.mark === entry.mark && held.at === entry.markAt) { if (await swap(ctx, at, held, undefined)) await ok(); else stay("Its mark changed"); } else stay("It has another mark now, or none");
              continue;
            }
            // The paths are Files' own, but they are checked like any other before they are used.
            if (!entry.to || pathSafety(entry.to).blocked || pathSafety(entry.from).blocked || inTrash(entry.to) || inTrash(entry.from) || [entry.to, entry.from].some((p) => p.split("/").includes(".."))) { stay("It can't be reached"); continue; }
            const { to, from } = entry, there = await host.stat(ctx, to);
            if (!there.exists || there.kind !== "file") { stay("It is no longer where the rule put it"); continue; }
            if (entry.did === "copied") {
              if (there.size !== entry.size || (there.mtime ?? undefined) !== entry.mtime) { stay("The copy was changed since, so it stays"); continue; }
              try { await host.trash(ctx, { path: to }); await ok(); } catch (error) { stay(text(error)); }
              continue;
            }
            if ((await host.stat(ctx, from)).exists && fold(from) !== fold(to)) { stay(NAME_USED); continue; }
            try {
              await knownIn(ctx, parentPath(from), entry.name, open);
              await ctx.cap("host.fs", "rename", { path: host.hostPath(to), to: host.hostPath(from) });
              back.moved.push({ from: to, to: from });
              await ok();
              await host.retrack(ctx, (at) => at === to ? from : at);
            } catch (error) { stay(host.isConflict(error) ? NAME_USED : text(error)); }
          }
          // Only folders the rule made, and only empty ones: without `recursive` the host refuses any other.
          for (const at of [...made].sort((a, b) => b.length - a.length)) await ctx.cap("host.fs", "remove", { path: host.hostPath(at) }).catch(async () => { if ((await host.stat(ctx, at)).exists) made.delete(at); });
          // One that went is not the rule's any more, whoever makes it again.
          if (made.size) { for (const entry of run.entries) if (entry.made) entry.made = entry.made.filter((at) => !made.has(at)); await kv.set(ctx, key, run); }
          back.text = back.left.length ? `${back.back ? "Part of it is undone" : "Nothing was undone"}: ${plural(back.left.length, "file")} stayed.` : "All of it is undone.";
          return back;
        });
        if (!out) throw coded("conflict", "The rules are at work right now. Try again in a moment.");
        return out;
      },
    } satisfies { [K in keyof RulesActions]: (input: RulesActions[K]["input"], ctx: WorkerCtx) => Promise<RulesActions[K]["output"]> },

    /** Folders moved: their rules go along, and so do the rules that put files in them. */
    async follow(ctx: WorkerCtx, moved: (path: string) => string): Promise<boolean> {
      if (ctx.settings?.[RULES_LAB] !== true) return true;
      // A file that has another name now is not new in its folder: it stays known, or goes on waiting, under that name.
      for (const folder of new Set(readRules(await kv.get(ctx, RULES_KEY)).map((r) => r.folder))) {
        const seen = await readSeen(ctx, folder);
        if (!seen) continue;
        const named = (name: string) => { const to = moved(joinPath(folder, name)); return parentPath(to) === folder ? to.slice(to.lastIndexOf("/") + 1) : name; };
        const known = seen.known.map(named), wait = Object.fromEntries(Object.entries(seen.wait).map(([name, w]) => [named(name), w]));
        if (known.some((name, i) => name !== seen.known[i]) || Object.keys(seen.wait).some((name) => named(name) !== name)) await saveSeen(ctx, { ...seen, known, wait });
      }
      for (let turn = 0; turn < 4; turn++) {
        const raw = await kv.get(ctx, RULES_KEY), rules = readRules(raw);
        const next = rules.map((r): Rule => {
          const folder = r.folder ? moved(r.folder) : "", to = "to" in r.act && r.act.to ? moved(r.act.to) : undefined;
          return folder === r.folder && (to === undefined || !("to" in r.act) || to === r.act.to) ? r : { ...r, folder, act: "to" in r.act && to !== undefined ? { ...r.act, to } : r.act };
        });
        if (next.every((r, i) => r === rules[i])) return true;
        if (!await swap(ctx, RULES_KEY, raw, storedRules(raw, next))) continue;
        for (const folder of new Set(rules.map((r) => r.folder))) {
          const to = folder && moved(folder), seen = to && to !== folder ? await readSeen(ctx, folder) : undefined;
          if (seen && to) { await kv.set(ctx, seenKey(to), { ...seen, folder: to }); await kv.remove(ctx, seenKey(folder)); }
        }
        return true;
      }
      return false;
    },
  };
}
