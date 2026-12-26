// Folder rules (Labs, `labsRules`): files sort themselves as they come into a folder. While Files is open it watches the folders with rules and
// lets the worker act (engine.ts); what came in while it was not is caught up with when it opens. With the switch off nothing is read,
// watched or drawn.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, IconButton, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { relativeTime } from "../core";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { joinPath, WORKSPACE } from "../policy";
import { isPaused, MAX_RULES, placeWords, plural, RULES_LAB, runWords, type Rule, type Run } from "./model";
import { changeRules, loadRules, loadRuns, type Held } from "./store";
import type { RulesInput, RulesRan } from "./engine";
import "./rules.css";

const RulesSheet = lazyPanel(() => import("./RulesSheet").then((m) => m.RulesSheet));
/** Folders watched at once; the others are looked at every few minutes. */
const WATCHED = 24, SOON = 600, EVERY = 5 * 60_000, LONGEST = 10 * 60_000;

export interface RulesNeeds {
  folder: string;
  workspace: string | undefined;
  noFolder: boolean;
  /** Paths with edits that are not saved: no rule touches them. */
  drafts: () => string[];
  /** A rule moved it: what Files shows of it follows. */
  moved: (from: string, to: string) => void;
  refresh: () => void;
  go: (folder: string) => void;
  list: () => HTMLElement | null;
  /** The start page stands in place of the list, so no folder is "this one". */
  atStart?: boolean;
}
const WEEK = 7 * 86_400_000;
export interface Rules { rows: MoreRow[]; strip: ComponentChildren; /** The strip has something to say, and is not only the sign. */ news: boolean; dot: (path: string) => ComponentChildren; words: (path: string) => ComponentChildren; layer: ComponentChildren;
  /** For the start page (start/), once there is a rule: how many are on, and what they did lately. */
  home?: { on: number; folders: number; resting: number; runs: readonly Run[]; open: (tab: "all" | "did") => void } }
export type RunRules = (input: RulesInput) => Promise<RulesRan>;

export function useRules(needs: RulesNeeds): Rules {
  const on = useLabSwitch(RULES_LAB) && !needs.noFolder, { workspace, folder } = needs;
  const now = useRef(needs);
  now.current = needs;
  const [held, setHeld] = useState<Held & { of: string | undefined }>(), [last, setLast] = useState<Run>(), [sheet, setSheet] = useState<{ folder: string; workspace: string | undefined; tab?: "all" | "did" }>(), [turn, setTurn] = useState(0), [undoing, setUndoing] = useState(false);
  const mine = on && held?.of === workspace ? held : undefined, rules = mine?.rules ?? [];
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const load = async () => {
    const at = now.current.workspace, [next, runs] = await Promise.all([loadRules(at), loadRuns(at)]);
    if (!live.current || at !== now.current.workspace) return;
    setHeld({ ...next, of: at }); setRuns(runs);
  };
  const [runs, setRuns] = useState<Run[]>([]);
  useEffect(() => { if (on) void load().catch(() => { /* The page says so when it is opened. */ }); else { setHeld(undefined); setRuns([]); } }, [on, workspace]);

  // ---- the runner: one call at a time, a folder that changed again meanwhile gets its turn after that
  const waiting = useRef(new Map<string, ReturnType<typeof setTimeout>>()), queue = useRef<Promise<unknown>>(Promise.resolve());
  const [run] = useState((): RunRules => (input) => {
    const work = async () => {
      const at = now.current.workspace, out = await api.rulesRun({ hold: now.current.drafts(), ...input });
      if (!live.current || at !== now.current.workspace) return out;
      if (out.moved?.length) { for (const { from, to } of out.moved) now.current.moved(from, to); }
      if (out.done || out.stayed) { now.current.refresh(); await load().catch(() => {}); }
      if (out.again) soon(input.folder, Math.min(LONGEST, out.again));
      return out;
    };
    const next = queue.current.then(work, work);
    queue.current = next.catch(() => {});
    return next;
  });
  function soon(where: string | undefined, ms: number) {
    const key = where ?? "\n";
    clearTimeout(waiting.current.get(key));
    waiting.current.set(key, setTimeout(() => { waiting.current.delete(key); void run(where === undefined ? {} : { folder: where }).catch(() => { /* It is tried again with the next change. */ }); }, ms));
  }
  const folders = [...new Set(rules.filter((r) => r.on).map((r) => r.folder))], watchKey = JSON.stringify(folders);
  useEffect(() => {
    if (!on || !mine) return;
    const paths = JSON.parse(watchKey) as string[], stops: (() => void)[] = [];
    let off = false;
    if (!paths.length) return;
    soon(undefined, SOON);
    for (const path of paths.slice(0, WATCHED)) void mini.fs.watch(joinPath(WORKSPACE, path), () => soon(path, SOON)).then((stop) => { if (off) stop(); else stops.push(stop); }, () => { /* The turn every few minutes finds it. */ });
    const every = setInterval(() => soon(undefined, 0), EVERY), shown = mini.on("visibility", (visible) => { if (visible) { soon(undefined, SOON); void load().catch(() => {}); } });
    return () => { off = true; for (const stop of stops) stop(); clearInterval(every); shown(); for (const timer of waiting.current.values()) clearTimeout(timer); waiting.current.clear(); };
  }, [on, !!mine, workspace, watchKey]);

  // The sheet speaks of the workspace it was opened in.
  const open = on && sheet && sheet.workspace === workspace ? sheet : undefined;
  useEffect(() => { if (sheet && !open) setSheet(undefined); }, [sheet, open]);
  const show = (tab?: "all" | "did") => { setTurn((n) => n + 1); setSheet({ folder, workspace, ...(tab ? { tab } : {}) }); };
  const counts = useMemo(() => { const out = new Map<string, number>(); for (const r of rules) if (r.on) out.set(r.folder, (out.get(r.folder) ?? 0) + 1); return out; }, [mine]);
  // What was done here lately is said for a day, or until the person puts it away.
  const latest = runs.find((r) => r.folder === folder), news = latest && latest.id !== last?.id && Date.now() - latest.at < 86_400_000 && latest.entries.some((e) => !e.undone) ? latest : undefined;

  if (!on) return { rows: [], strip: null, news: false, dot: () => null, words: () => null, layer: null };
  const here = rules.filter((r) => r.folder === folder), active = here.filter((r) => r.on), resting = active.filter((r) => mine && isPaused(r, mine.states));
  const undo = async (id: string) => {
    if (undoing) return;
    setUndoing(true);
    try {
      const out = await api.rulesUndo(id);
      for (const { from, to } of out.moved) now.current.moved(from, to);
      mini.ui.toast(out.text); now.current.refresh();
    } catch (e) { mini.ui.toastError(explain(e)); }
    finally { if (live.current) { setUndoing(false); await load().catch(() => {}); } }
  };
  const change = async (next: (all: Rule[]) => Rule[]) => {
    const at = workspace;
    if (!await changeRules(at, (all) => next(all).slice(0, MAX_RULES))) throw new Error("Files could not save the rules. Try again.");
    await load();
    // What is here now is noted at once, so only what comes after this counts as new.
    if (at === now.current.workspace) await run({}).catch(() => undefined);
    await load();
  };
  const did = news?.entries.filter((e) => e.did && !e.undone) ?? [];
  return {
    rows: [needs.atStart ? { key: "rules", label: rules.length ? "Folder rules…" : "Sort a folder by rules…", icon: "wand", disabled: !mine, onSelect: () => show(rules.length ? "all" : undefined) } : { key: "rules", label: here.length ? "Rules for this folder…" : "Sort this folder by rules…", icon: "wand", ...(here.length ? { sub: `${plural(active.length, "rule")} on` } : {}), disabled: !mine, onSelect: () => show() }],
    home: mine && rules.length > 0 ? { on: rules.filter((r) => r.on).length, folders: counts.size, resting: rules.filter((r) => r.on && isPaused(r, mine.states)).length,
      runs: runs.filter((r) => Date.now() - r.at < WEEK && r.entries.some((e) => e.did && !e.undone)), open: show } : undefined,
    news: !!news || resting.length > 0,
    strip: (active.length > 0 || news) && <div class={`rules-strip${resting.length ? " warn" : ""}`}>
      <Icon name={resting.length ? "warn" : "wand"} size={13} />
      <p role="status">{resting.length ? `${plural(resting.length, "rule rests", "rules rest")} here: ${mine?.states[resting[0]?.id ?? ""]?.why ?? "it did not work"}`
        : news ? <>{runWords({ entries: news.entries.filter((e) => !e.undone) })}<span> · {relativeTime(news.at)}</span></> : `${plural(active.length, "rule sorts", "rules sort")} new files here`}</p>
      {news && !resting.length && did.length > 0 && <LinkButton disabled={undoing} onClick={() => void undo(news.id)}>Undo</LinkButton>}
      <LinkButton onClick={() => show(news && !resting.length ? "did" : undefined)}>Show</LinkButton>
      {news && !resting.length && <IconButton icon="x" size={14} label="Put this line away" onClick={() => { setLast(news); needs.list()?.focus({ preventScroll: true }); }} />}
    </div>,
    dot: (path) => counts.has(path) && <i class="rules-dot"><Icon name="wand" size={9} /></i>,
    words: (path) => { const n = counts.get(path); return n ? <span class="sr-only">, {plural(n, "rule sorts", "rules sort")} new files here</span> : null; },
    layer: open && mine && <RulesSheet key={turn} folder={open.folder} place={placeWords(open.folder)} workspace={workspace} held={mine} runs={runs} tab={open.tab ?? "here"} undoing={undoing} change={change} run={run} undo={undo}
      go={(to) => { setSheet(undefined); needs.go(to); }} reload={load} onClose={() => { setSheet(undefined); setTimeout(() => document.querySelector<HTMLElement>('.files [aria-haspopup="menu"][aria-label="More"]')?.focus({ preventScroll: true }), 0); }} />,
  };
}
