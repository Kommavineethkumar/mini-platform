// "Your commands": every command of the person's own in one place, made and changed here, and the words and shortcuts they gave to
// anything else in the command bar. What is saved is the command bar's one setting (state/launcherSettings.ts) and the shortcuts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import type { LauncherChange, LauncherOwnCommand } from "@mini/types/launcherSettings";
import { AppIcon, Button, Empty, Icon, Kbd, PageHead, Tabs, formatShortcut, useUnsaved } from "@mini/kit";
import { api } from "../../api/client";
import { foundWords, reloadFoundWords } from "../../state/foundWords";
import { labHyper } from "../../state/labs";
import { launcherApps } from "../../state/launcher";
import { changeLauncherSettings, launcherSettings, wireLauncherSettings } from "../../state/launcherSettings";
import { saveShortcutPrefs, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { assign, bindingOf, formatChord, resetTo } from "../../state/shortcutsModel";
import { agentApp, catalogVersion, pressLauncherRow, toast } from "../../state/store";
import { usableAppActions } from "../../state/teamWrites";
import { readWord, type Words } from "../../frame/palette/ownWords";
import { pinName } from "../../frame/palette/pins";
import { ownId } from "../../frame/picker/customize";
import { asksLine } from "../../frame/picker/ownFill";
import { screenActions } from "../../frame/picker/rows";
import { plural } from "../common/format";
import { useLoad, useRowMotion } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { Page } from "../common/ui";
import { useLauncherTitles } from "../settings/launcherTitles";
import { bringBack } from "../settings/YourLauncher";
import { Editor, type Reach } from "./Editor";
import { Names } from "./Names";
import { commandOf, draftFrom, draftOf, emptyDraft, fillable, problemOf, startersNow, type Draft, type Problem, type Starter } from "./model";
import { launcherCommandsOf } from "@mini/types/launcher";
import "./commands.css";

interface Open { draft: Draft; reach: Reach; /** As it was opened, to tell whether anything changed. */ was: string }
const mark = (d: Draft, r: Reach): string => JSON.stringify([{ ...d, steps: d.steps.map((s) => s.step) }, r]);
const opened = (draft: Draft, reach: Reach, fresh = false): Open => ({ draft, reach, was: fresh ? "" : mark(draft, reach) });
/** What is being made stays while another page is looked at. In this window's memory only. */
let kept: Open | null = null;

const NO_REACH: Reach = { word: "", key: null, pinned: false };
const rowOf = (id: string) => `own:${id}`;
const keyOpts = () => ({ os: shortcutOs, hyper: labHyper.peek() });
const keyOf = (row: string): string | null => bindingOf(shortcutPrefs.value.overrides, `row:${row}`, "key", { os: shortcutOs, hyper: labHyper.value });

/** The apps a command uses, once each, in the order of its steps. */
function appsIn(c: LauncherOwnCommand, actions: ReadonlyMap<string, ActionInfo>): string[] {
  const steps = c.do === "steps" ? c.steps : [c];
  return [...new Set(steps.flatMap((s) => (s.do === "open" ? [s.app] : s.do === "run" ? [actions.get(s.action)?.appId ?? ""] : [])).filter(Boolean))];
}

export function CommandsPage(props: PageProps) {
  const s = launcherSettings.value;
  const [tab, setTab] = useState<"commands" | "names">("commands");
  const [open, setOpen] = useState<Open | null>(kept);
  const [next, setNext] = useState<{ go: () => void } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { wireLauncherSettings(); reloadFoundWords(); }, []);
  useEffect(() => { kept = open; }, [open]);

  const apps = launcherApps.value, slim = usableAppActions.value;
  // The full list has what each action takes and gives; until it is here the short one names them.
  const full = useLoad(() => api.actions(), [catalogVersion.value, slim.length], { cacheKey: "command-actions" });
  const { actions, list, first } = useMemo(() => {
    const may = new Set(slim.map((a) => `${a.appId}/${a.id}`)), all = (full.data ?? []).filter((a) => may.has(`${a.appId}/${a.id}`)), use = all.length ? all : slim;
    const screens = screenActions(apps.map((a) => ({ id: a.id, manifest: a.manifest })));
    return { actions: new Map(use.map((a) => [a.id, a])), list: use.filter((a) => !screens.has(`action:${a.id}`) && fillable(a)), first: new Set(apps.flatMap((a) => launcherCommandsOf(a.manifest).flatMap((c) => (c.mode === "run" && c.action ? [c.action] : [])))) };
  }, [full.data, slim, apps]);

  const dirty = !!open && mark(open.draft, open.reach) !== open.was;
  useUnsaved(dirty && !!open?.draft.steps.length);
  /** Go on, or ask first while something here is not saved. */
  const leave = (go: () => void) => { if (dirty && open && (open.draft.steps.length || open.draft.id)) setNext({ go }); else go(); };
  const show = (o: Open | null) => { setNext(null); setProblem(null); setOpen(o); };
  const reachOf = (id: string): Reach => { const row = rowOf(id); return { word: s.aliases[row] ?? "", key: keyOf(row), pinned: s.pins.includes(row) }; };
  const edit = (c: LauncherOwnCommand) => { if (open?.draft.id === c.id) return; leave(() => show(opened(draftOf(c), reachOf(c.id)))); };
  const make = (d: Draft = emptyDraft()) => leave(() => { setTab("commands"); show(opened(d, NO_REACH, d.steps.length > 0)); });

  // Opened at one of them, or at a new one: `commands/new`, `commands/<id>`.
  const sub = typeof props.params?.sub === "string" ? props.params.sub : "", asked = props.params?.at;
  const came = useRef("");
  useEffect(() => {
    const key = `${sub} ${String(asked ?? "")}`;
    if (!sub || came.current === key) return;
    if (sub === "names") { came.current = key; setTab("names"); return; }
    if (sub === "new") { came.current = key; make(); return; }
    const c = s.commands.find((x) => x.id === sub);
    if (c) { came.current = key; setTab("commands"); edit(c); }
  }, [sub, asked, s.commands]);

  const titles = useLauncherTitles(tab === "names" || Object.keys(s.aliases).length > 0);
  const words: Words = { aliases: s.aliases, found: foundWords.value, name: (row) => s.commands.find((c) => rowOf(c.id) === row)?.title ?? (pinName(row, titles).listed ? pinName(row, titles).name : "something else") };
  const read = open ? readWord(open.reach.word, { row: rowOf(open.draft.id ?? " new") }, words) : null;
  const wordProblem = read && "problem" in read ? read.problem : null;

  const save = async (then?: "try") => {
    if (!open || busy) return;
    const { draft, reach } = open, no = problemOf(draft, actions);
    setProblem(no);
    if (no || !read || "problem" in read) return;
    setBusy(true);
    try {
      const id = draft.id ?? ownId(draft.title, new Set(launcherSettings.peek().commands.map((c) => c.id))), row = rowOf(id), before = launcherSettings.peek();
      const changes: LauncherChange[] = [{ do: "command", command: commandOf(draft, id) }];
      if ((before.aliases[row] ?? null) !== read.word) changes.push({ do: "alias", row, alias: read.word });
      if (reach.pinned !== before.pins.includes(row)) changes.push(reach.pinned ? { do: "pin", row } : { do: "unpin", row });
      const why = await changeLauncherSettings(...changes);
      if (why) { setProblem({ where: "steps", text: why }); return; }
      const prefs = shortcutPrefs.peek(), cmd = `row:${row}`;
      if (bindingOf(prefs.overrides, cmd, "key", keyOpts()) !== reach.key) await saveShortcutPrefs({ ...prefs, overrides: assign(prefs.overrides, cmd, "key", reach.key, keyOpts(), reach.from) });
      const { from: _, ...now } = reach, saved: Draft = { ...draft, id };
      show(opened(saved, { ...now, word: read.word ?? "" }));
      if (then === "try") pressLauncherRow(row);
    } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    const before = launcherSettings.peek(), prefs = shortcutPrefs.peek(), c = before.commands.find((x) => x.id === id), cmd = `row:${rowOf(id)}`;
    if (!c) return;
    const why = await changeLauncherSettings({ do: "remove", id });
    if (why) { toast(why, { icon: "warn" }); return; }
    const had = prefs.overrides[cmd];
    if (had) await saveShortcutPrefs({ ...prefs, overrides: resetTo(prefs.overrides, cmd) });
    show(null);
    toast(`Deleted ${c.title}.`, c.madeBy ? { icon: "trash" } : { icon: "trash", action: "Undo", undo: true, onAction: () => void changeLauncherSettings(...bringBack(before, c)).then(async (no) => {
      if (no) { toast(no, { icon: "warn" }); return; }
      if (had) { const p = shortcutPrefs.peek(); await saveShortcutPrefs({ ...p, overrides: { ...p.overrides, [cmd]: had } }); }
      show(opened(draftOf(c), reachOf(id)));
    }) });
  };

  const rows = useRef<HTMLUListElement>(null);
  useRowMotion(rows, s.commands.map((c) => c.id));
  const starters = startersNow(actions);
  const blank = !open && !s.commands.length;
  const starterCards = (title: string) => starters.length > 0 && (
    <div class="cmd-starters">
      <h2 class="cap">{title}</h2>
      <ul>{starters.map((x: Starter) => (
        <li key={x.id}><button type="button" class="cmd-starter card" onClick={() => make(draftFrom(x))}>
          <span class="cmd-starter-icon"><Icon name={x.icon} size={18} /></span>
          <span class="cmd-starter-title">{x.title}</span>
          <span class="muted">{x.says}</span>
        </button></li>
      ))}</ul>
    </div>
  );
  return (
    <Page ownFocus>
      <div class="cmd-page">
        <div class="cmd-head">
          <PageHead icon="zap" title="Your commands" sub={`Things you do often, one press away in the command bar (${formatShortcut("Mod+K")}).`}
            right={!blank && tab === "commands" ? <Button kind="primary" icon="plus" onClick={() => make()}>New command</Button> : undefined} />
          <Tabs label="What to see" value={tab} onChange={setTab} items={[{ value: "commands", label: "Commands" }, { value: "names", label: "Names and shortcuts" }]} />
        </div>
        {tab === "names" ? <Names titles={titles} words={words} onCommand={(id) => { const c = s.commands.find((x) => x.id === id); setTab("commands"); if (c) edit(c); }} />
          : blank ? (
            <div class="cmd-blank" data-page-scroll="">
              <Empty icon="zap" title="Make your first command" sub="Add an event, a note or a task from the command bar, or do several things with one press." action={<Button kind="primary" icon="plus" onClick={() => make()}>New command</Button>} />
              {starterCards("Or start from one of these")}
            </div>
          ) : (
            <div class="cmd-grid" data-open={open ? "" : undefined}>
              <nav class="cmd-list" aria-label="Your commands" data-page-scroll="">
                <ul ref={rows}>
                  {open && !open.draft.id && <li><button type="button" class="cmd-row" aria-current="true"><span class="cmd-row-icon" data-new=""><Icon name={open.draft.icon} size={16} /></span><span class="cmd-row-text"><span class="cmd-row-title">{open.draft.title.trim() || "New command"}</span><span class="muted">Not saved yet</span></span></button></li>}
                  {s.commands.map((c) => { const row = rowOf(c.id), key = keyOf(row), used = appsIn(c, actions), word = s.aliases[row]; return (
                    <li key={c.id} data-flip-key={c.id}><button type="button" class="cmd-row" aria-current={open?.draft.id === c.id ? "true" : undefined} onClick={() => edit(c)}>
                      <span class="cmd-row-icon"><Icon name={c.icon ?? "zap"} size={16} /></span>
                      <span class="cmd-row-text">
                        <span class="cmd-row-title">{c.title}{s.pins.includes(row) && <Icon name="pin" size={11} />}</span>
                        <span class="muted">{c.madeBy ? `Made by ${c.madeBy.name}` : c.asks ? asksLine(c.asks) : c.do === "steps" ? plural(c.steps.length, "step") : c.subtitle ?? "Runs at once"}</span>
                      </span>
                      <span class="cmd-row-end">
                        {(word || key) && <span class="cmd-row-keys">{word && <span class="chip">{word}</span>}{key && <Kbd silent>{formatChord(key, shortcutOs)}</Kbd>}</span>}
                        {used.length > 0 && <span class="cmd-row-apps" aria-hidden="true">{used.slice(0, 3).map((id) => <AppIcon key={id} src={api.iconUrl(id)} size={15} fallback="box" />)}</span>}
                      </span>
                    </button></li>
                  ); })}
                </ul>
              </nav>
              {open ? (
                <Editor draft={open.draft} reach={open.reach} actions={actions} list={list} first={first} apps={apps} agent={!!agentApp.value} madeBy={s.commands.find((c) => c.id === open.draft.id)?.madeBy}
                  dirty={dirty} busy={busy} problem={problem} wordProblem={wordProblem} leaving={!!next} onStay={() => setNext(null)} onLeave={() => { const go = next?.go; setNext(null); setProblem(null); go?.(); }}
                  change={(draft) => { setNext(null); setProblem(null); setOpen((o) => o && { ...o, draft }); }} changeReach={(reach) => setOpen((o) => o && { ...o, reach })} onSave={(then) => void save(then)}
                  onTry={() => { if (open.draft.id) pressLauncherRow(rowOf(open.draft.id)); }} onDelete={open.draft.id ? () => void remove(open.draft.id!) : undefined}
                  onCopy={open.draft.id ? () => make({ ...draftOf(commandOf(open.draft, "x")), id: null, title: `${open.draft.title.trim()} copy`.slice(0, 60) }) : undefined} onClose={() => leave(() => show(null))} />
              ) : <div class="cmd-blank" data-page-scroll="">{starterCards("Start from one of these, or pick one of yours")}</div>}
            </div>
          )}
      </div>
    </Page>
  );
}
