// Folder rules (Labs): the page. The rules of this folder in their order, those of every folder, and what all of them did.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, EmptyPanel, Icon, IconButton, LinkButton, Segmented, Sheet, Toggle } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import { relativeTime } from "../core";
import { FLAGS_KEY } from "../flags/model";
import { useLabSwitch } from "../labSwitch";
import { MoreMenu } from "../MoreMenu";
import { didWords, isPaused, MAX_RULES, placeWords, plural, problemOf, READY, ruleWords, runWords, type Rule, type Run } from "./model";
import { FitList, fitsIn, useFolder } from "./Preview";
import { RuleForm } from "./RuleForm";
import { newId, type Held } from "./store";
import type { RunRules } from "./useRules";

type Tab = "here" | "all" | "did";
const TABS: { value: Tab; label: string }[] = [{ value: "here", label: "This folder" }, { value: "all", label: "All folders" }, { value: "did", label: "What they did" }];
type View = { at: "list" } | { at: "form"; rule: Rule; isNew: boolean } | { at: "run"; folder: string; rule?: Rule };

export interface RulesSheetProps {
  folder: string; place: string; workspace: string | undefined; held: Held; runs: Run[]; tab: Tab; undoing: boolean;
  change: (next: (all: Rule[]) => Rule[]) => Promise<void>; run: RunRules; undo: (id: string) => Promise<void>; go: (folder: string) => void; reload: () => Promise<void>; onClose: () => void;
}

export function RulesSheet(p: RulesSheetProps): JSX.Element {
  const { folder, held } = p, { rules, states, names } = held, marks = useLabSwitch(FLAGS_KEY);
  const [tab, setTab] = useState<Tab>(p.tab), [view, setView] = useState<View>({ at: "list" }), [busy, setBusy] = useState(false), [failed, setFailed] = useState(""), [removed, setRemoved] = useState<{ rule: Rule; at: number }>();
  const body = useRef<HTMLDivElement>(null), first = useRef(true);
  // Another step of the page begins at its top, with the keyboard in it.
  useEffect(() => { if (first.current) { first.current = false; return; } body.current?.focus({ preventScroll: true }); body.current?.scrollIntoView?.({ block: "start" }); }, [view.at]);
  const here = rules.filter((r) => r.folder === folder);
  const save = async (next: (all: Rule[]) => Rule[], after?: () => void) => {
    if (busy) return;
    setBusy(true); setFailed("");
    try { await p.change(next); after?.(); } catch (e) { setFailed(explain(e)); } finally { setBusy(false); }
  };
  const begin = (make?: (folder: string) => Pick<Rule, "when" | "act">) => setView({ at: "form", isNew: true, rule: { id: newId(), folder, on: true, at: 0, ...(make?.(folder) ?? { when: {}, act: { do: "move", to: folder ? `${folder}/Sorted` : "Sorted" } }) } });
  /** Up or down among the rules of its own folder. */
  const shift = (rule: Rule, by: -1 | 1) => void save((all) => {
    const own = all.filter((r) => r.folder === rule.folder), i = own.findIndex((r) => r.id === rule.id), other = own[i + by];
    if (i < 0 || !other) return all;
    return all.map((r) => r.id === rule.id ? other : r.id === other.id ? own[i] as Rule : r);
  });

  const card = (rule: Rule, i: number, of: number) => {
    const state = states[rule.id], paused = rule.on && isPaused(rule, states), said = ruleWords(rule, names);
    const line = !rule.on ? "Off" : paused ? undefined : state?.did ? `${plural(state.did, "file")} so far${state.last ? `, the last one ${relativeTime(state.last).toLowerCase()}` : ""}` : "Waits for the first file";
    return <li key={rule.id} class={`rules-card${rule.on ? "" : " off"}${paused ? " rest" : ""}`}>
      <Toggle on={rule.on} disabled={busy} label={said} onChange={(on) => void save((all) => all.map((r) => r.id === rule.id ? { ...r, on, at: Date.now() } : r))} />
      <div class="rules-say"><button type="button" onClick={() => setView({ at: "form", rule, isNew: false })} title="Change this rule"><RuleSaid rule={rule} words={said} /></button>
        {line && <small>{line}</small>}
        {paused && <p class="rules-note warn"><Icon name="warn" size={13} /><span>It rests after {plural(state?.fails ?? 3, "try", "tries")}. {state?.why}</span><LinkButton disabled={busy} onClick={() => void save((all) => all.map((r) => r.id === rule.id ? { ...r, at: Date.now() } : r))}>Turn on again</LinkButton></p>}</div>
      <div class="rules-tools">
        {of > 1 && <><IconButton icon="up" size={14} label="Move up" disabled={busy || i === 0} onClick={() => shift(rule, -1)} /><IconButton icon="down" size={14} label="Move down" disabled={busy || i === of - 1} onClick={() => shift(rule, 1)} /></>}
        <MoreMenu label="More for this rule" menuLabel="Rule" width={220} groups={[[
          { key: "change", label: "Change…", icon: "edit", onSelect: () => setView({ at: "form", rule, isNew: false }) },
          { key: "run", label: "Run on what is here…", icon: "play", onSelect: () => setView({ at: "run", folder: rule.folder, rule }) }],
        [{ key: "remove", label: "Remove", icon: "trash", onSelect: () => { const at = rules.indexOf(rule); void save((all) => all.filter((r) => r.id !== rule.id), () => setRemoved({ rule, at })); } }]]} /></div>
    </li>;
  };
  const ready = <section class="rules-ready" aria-label="Ready-made rules"><h3>{here.length ? "Or start from one of these" : "Start from one of these"}</h3>
    <ul>{READY.map((r) => <li key={r.key}><button type="button" onClick={() => begin(r.make)}><span class="rules-ready-mark" aria-hidden="true"><Icon name={r.icon} size={16} /></span><span><strong>{r.title}</strong><small>{r.sub}</small></span></button></li>)}</ul></section>;

  const list = () => {
    if (tab === "did") return <Record runs={p.runs} undoing={p.undoing} undo={p.undo} go={p.go} />;
    if (tab === "all") {
      const folders = [...new Set(rules.map((r) => r.folder))];
      if (!folders.length) return <EmptyPanel size="compact" icon="wand" title="No folder has rules yet" body="Add the first one for the folder you are in." action={{ label: "Add a rule", icon: "plus", onClick: () => begin() }} />;
      return <>{folders.map((at) => { const own = rules.filter((r) => r.folder === at); return <section key={at} class="rules-folder" aria-label={placeWords(at)}><header><Icon name="folder" size={14} /><h3 title={at}>{placeWords(at)}</h3>{at === folder ? <small>You are here</small> : <LinkButton onClick={() => p.go(at)}>Open</LinkButton>}</header><ul class="rules-list">{own.map((r, i) => card(r, i, own.length))}</ul></section>; })}</>;
    }
    return <>
      {here.length > 0 && <ul class="rules-list">{here.map((r, i) => card(r, i, here.length))}</ul>}
      {here.length > 1 && <p class="rules-hint">They go from the top down. A file that is moved has left, so the rules below don't see it.</p>}
      {ready}
    </>;
  };

  if (view.at === "run") return <RunHere key={view.rule?.id ?? "all"} {...p} folder={view.folder} rule={view.rule} body={body} back={() => { setView({ at: "list" }); }} done={() => { setView({ at: "list" }); setTab("did"); }} />;
  const form = view.at === "form" ? view : undefined, wrong = form ? problemOf(form.rule) : "", sure = !!form && !wrong;
  const anyOn = here.some((r) => r.on);
  return <Sheet title={form ? form.isNew ? "New rule" : "Change the rule" : `Rules for ${p.place}`} sub={form ? `For ${placeWords(form.rule.folder)}` : "Files that come in sort themselves while Files is open. Nothing is replaced or deleted."} width={560} scrim onClose={p.onClose}
    footer={form ? <><Button disabled={busy} onClick={() => setView({ at: "list" })}>Back</Button><Button kind="primary" disabled={!sure || busy} onClick={() => void save((all) => { const next = { ...form.rule, on: form.isNew || form.rule.on, at: Date.now() }; return form.isNew ? [...all, next] : all.map((r) => r.id === next.id ? next : r); }, () => { setView({ at: "list" }); setTab("here"); })}>{form.isNew ? "Turn on" : "Save"}</Button></>
      : <>{tab === "here" && anyOn && <Button icon="play" disabled={busy} onClick={() => setView({ at: "run", folder })}>Run on what is here…</Button>}{tab !== "did" && <Button kind="primary" icon="plus" disabled={busy || rules.length >= MAX_RULES} onClick={() => begin()}>Add a rule</Button>}{tab === "did" && <Button onClick={p.onClose}>Close</Button>}</>}>
    <div ref={body} class="rules" tabIndex={-1}>
      {failed && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setFailed("")}>{failed}</Banner>}
      {form ? <RuleForm rule={form.rule} folder={form.rule.folder} names={names} marks={marks} onChange={(rule) => setView({ ...form, rule })} /> : <>
        <Segmented label="Which rules" items={TABS} value={tab} onChange={setTab} />
        {removed && <Banner tone="info" action={<Button size="sm" disabled={busy} onClick={() => void save((all) => [...all.slice(0, removed.at), { ...removed.rule, at: Date.now() }, ...all.slice(removed.at)], () => setRemoved(undefined))}>Put it back</Button>} onDismiss={() => setRemoved(undefined)}>The rule is removed. Files it sorted stay where they are.</Banner>}
        {list()}</>}
    </div>
  </Sheet>;
}

/** The sentence, with what was chosen in it standing out. */
function RuleSaid({ rule, words }: { rule: Rule; words: string }): JSX.Element {
  const [when = words, then = ""] = words.split(/ arrives, /), icon = rule.act.do === "copy" ? "copy" : rule.act.do === "rename" ? "edit" : rule.act.do === "mark" ? "flag" : "folder", first = then.split(" ", 1)[0] ?? "";
  return <><span class="rules-when">{when} arrives,</span> <strong><span><Icon name={icon} size={13} />{first}</span>{then.slice(first.length)}</strong></>;
}

/** "Run on what is here": every file that fits, what would happen to it, and any of them can be left out. */
function RunHere({ folder, rule, held, run, back, done, body, onClose, reload }: RulesSheetProps & { rule?: Rule; body: { current: HTMLDivElement | null }; back: () => void; done: () => void }): JSX.Element {
  const { entries, alone, failed } = useFolder(folder), [out, setOut] = useState<ReadonlySet<string>>(new Set()), [work, setWork] = useState<{ done: number; of: number }>(), [wrong, setWrong] = useState("");
  const rules = rule ? [rule] : held.rules.filter((r) => r.folder === folder && r.on), fits = useMemo(() => entries && !alone ? fitsIn(rules, entries, folder) : [], [entries, alone]), take = fits.filter((f) => !out.has(f.file.name));
  const go = async () => {
    let names = take.map((f) => f.file.name), id: string | undefined, stayed = 0;
    const of = names.length;
    setWork({ done: 0, of }); setWrong("");
    try {
      while (names.length) {
        const got = await run({ folder, here: { names, ...(rule ? { rule: rule.id } : {}) }, ...(id ? { run: id } : {}) });
        if (got.busy) { await new Promise((ok) => setTimeout(ok, 1000)); continue; }
        id ??= got.runs[0]; stayed += got.stayed;
        const left = got.more ?? [];
        if (left.length >= names.length) break;
        names = left;
        setWork({ done: of - names.length, of });
      }
      await reload();
      if (stayed) mini.ui.toast(`${plural(stayed, "file")} stayed. See why under What they did.`);
      done();
    } catch (e) { setWork(undefined); setWrong(explain(e)); }
  };
  return <Sheet title="Run on what is here" sub={rule ? ruleWords(rule, held.names) : `The ${plural(rules.length, "rule")} of ${placeWords(folder)}, once, on the files that are there now.`} width={560} scrim onClose={onClose}
    footer={<><Button disabled={!!work} onClick={back}>Back</Button><Button kind="primary" disabled={!take.length || !!work} onClick={() => void go()}>{work ? `${work.done} of ${work.of}…` : take.length ? `Run on ${plural(take.length, "file")}` : "Run"}</Button></>}>
    <div ref={body} class="rules" tabIndex={-1}>
      {(failed || wrong) && <Banner tone="danger" role="alert">{failed || wrong}</Banner>}
      {alone ? <EmptyPanel size="compact" icon="folder" title="This folder stays as it is" body={alone} /> : !entries ? !failed && <EmptyPanel size="compact" kind="loading" title={`Reading ${placeWords(folder)}`} />
        : !fits.length ? <EmptyPanel size="compact" icon="check" title="No file here fits" body="They are where they belong, or no rule is about them." />
        : <><p class="rules-hint">Nothing happens until you press Run. One Undo takes all of it back, for 30 days.</p><FitList fits={fits} folder={folder} names={held.names} out={out} onOut={(name, leave) => setOut((all) => { const next = new Set(all); if (leave) next.add(name); else next.delete(name); return next; })} most={40} /></>}
    </div>
  </Sheet>;
}

const dayOf = (at: number, now = Date.now()): string => { const day = (t: number) => new Date(t).setHours(0, 0, 0, 0), n = Math.round((day(now) - day(at)) / 86_400_000); return n <= 0 ? "Today" : n === 1 ? "Yesterday" : new Date(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }); };
const SHOWN = 5;
function Record({ runs, undoing, undo, go }: Pick<RulesSheetProps, "runs" | "undoing" | "undo" | "go">): JSX.Element {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (!runs.length) return <EmptyPanel size="compact" icon="history" title="Nothing yet" body="What the rules do is written here, with the reason, and can be undone for 30 days." />;
  const days: [string, Run[]][] = [];
  for (const run of runs) { const day = dayOf(run.at); if (days.at(-1)?.[0] === day) days.at(-1)?.[1].push(run); else days.push([day, [run]]); }
  return <>{days.map(([day, all]) => <section key={day} class="rules-day" aria-label={day}><h3>{day}</h3>{all.map((run) => {
    const live = run.entries.filter((e) => e.did && !e.undone), gone = !live.length && run.entries.some((e) => e.undone), more = open.has(run.id), shown = more ? run.entries : run.entries.slice(0, SHOWN);
    return <article key={run.id} class={gone ? "undone" : undefined}>
      <header><time dateTime={new Date(run.at).toISOString()}>{new Date(run.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time><span><button type="button" class="rules-place-link" title={run.folder} onClick={() => go(run.folder)}>{placeWords(run.folder)}</button><strong>{gone ? "Undone" : runWords({ entries: run.entries.filter((e) => !e.undone) })}</strong>{run.asked && <small>You asked for it</small>}</span>
        {live.length > 0 && <Button size="sm" icon="undo" disabled={undoing} onClick={() => void undo(run.id)}>Undo</Button>}</header>
      <ul>{shown.map((e, i) => <li key={i} class={e.error || e.begun ? "stayed" : e.undone ? "undone" : undefined} title={e.say}><span>{didWords(e)}</span><small>{e.undone ? "Undone. " : ""}Because it is {/^“|^larger|^not/.test(e.why) ? "a file with " : ""}{e.why.replace("larger than", "more than").replace("not changed for", "no change for")}</small></li>)}</ul>
      {run.entries.length > shown.length && <button type="button" class="rules-more" onClick={() => setOpen((was) => new Set(was).add(run.id))}>Show {run.entries.length - shown.length} more</button>}
    </article>;
  })}</section>)}</>;
}
