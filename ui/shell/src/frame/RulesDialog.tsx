// What happens by itself in a workspace or project (docs/design/team-rules.md): the team's rules with a switch for each, the form that
// adds or changes one, and what they did, with who set it off. Whoever can only look reads all of it and changes nothing.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Field, IconButton, ListRow, Segmented, Select, Skeleton, Toggle, Waiting, agoInline, useMakesRoom } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { RULES_MAX, aboutTeam, askedOfNew, forNobody, isStanding, missingIn, ruleWords, startsByDay, startsWithTask, stepsFor, undoable, waitsFor, withNames, type Rule, type RuleWords, type Run, type When } from "@mini/types/teamRules";
import { useRowMotion, useSettleBelow } from "../pages/common/hooks";
import { SaidWhenSettled } from "../pages/common/said";
import { openItemOf } from "../state/itemDiscussions";
import { EACH, appChoices, askChoices, askDays, askWrong, choices, dayChoices, draftOf, eachDays, eachOf, eventDay, firstDay, hourChoices, ideas, stillChoices, labelChoices, labelsOf, listed, maySay, newDraft, newStep, ruleOf, sameDraft, setChoices, setOf, tableChoices, typedLabel, typedQuestion, typedSays, typedText, typedTitle, underChoices, withOn, withSet, type Do, type Draft, type On, type Place, type StepDraft } from "../state/ruleDraft";
import { placesNear } from "../state/ruleElsewhere";
import { openGoals } from "../state/goalsStore";
import { openLooks } from "../state/lookBackStore";
import { openPolls } from "../state/pollsStore";
import { placeName, placeWord } from "../state/starters";
import { toast } from "../state/store";
import { closeRules, rulesHeard, rulesSheet } from "../state/teamRulesOpen";
import { dropRule, keepRule, readBoard, readRules, rulesForMe, turnRule, undoRule, type Kept, type Rules } from "../state/teamRulesStore";
import { NOW_MAX, already, alreadyWords, doForThese, idFor, saidOn, type Found } from "../state/teamRulesAlready";
import { undoRun } from "../state/teamRulesRun";
import { TEAMBOARD_APP } from "../state/inboxLogic";
import { focusFrontView } from "./focusReturn";
import { LookOnly } from "./LookOnly";
import { AnswerFields } from "./QuestionAnswers";
import { OtherStepFields } from "./RuleOtherFields";
import { firstOther, otherTables } from "../state/ruleOtherDraft";
import { waitsForLine } from "../state/ruleRecordDraft";
import { RecordStepFields, RecordWhenFields, withTable } from "./RuleRecordFields";
import { RulesTake } from "./RulesTake";
import "./rules.css";

export function RulesDialog() {
  const it = rulesSheet.value;
  return it ? <Sheet key={it.scope.key} it={it} /> : null;
}

/** What a rule that was just saved or switched on is for. */
const onFor = (w: When): string => (w.on === "time" ? `The rule is on, and first runs on ${firstDay(w)}` : `The rule is on, for ${w.on === "free" ? "tasks nobody takes" : w.on === "reached" ? "goals that are reached" : w.on === "closed" ? "polls that close" : w.on === "joined" ? "whoever joins" : w.on === "row" ? (w.where ? "rows that say so" : "rows that are added") : w.on === "record" ? `what happens in ${w.app.name}` : startsByDay(w.on) ? (w.on === "still" ? "tasks that stand still" : `what becomes ${w.on === "late" ? "late" : "due soon"}`) : "what is done"} from now on`);

/** The first thing to do in the dialog, for the keyboard, when what it was on is gone. */
const waits = (app: string): string => `${app} is not in your Mini, or does not share its records, so this waits for a teammate who has it.`;
const FIRST = ".rules-list h3, .rules-ideas button, .rules-add";
function Sheet({ it }: { it: NonNullable<typeof rulesSheet.value> }) {
  const { scope } = it, did = !!it.did;
  const place = placeName(scope), word = placeWord(scope), may = scope.capabilities.canWrite;
  const [read, setRead] = useState<Rules | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0), [tab, setTab] = useState<"rules" | "did">(did ? "did" : "rules");
  const [form, setForm] = useState<{ was: Rule | null; from: Draft; draft: Draft } | null>(null), [taking, setTaking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const [board, setBoard] = useState<unknown>(null), [found, setFound] = useState<{ what: string; tasks: Found[] } | null>(null), [too, setToo] = useState(false);
  const live = useRef(true), box = useRef<HTMLDivElement>(null), go = useRef("");
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const again = async () => { const r = await readRules(scope).catch(() => null); if (live.current && r) setRead(r); return r; };
  const heard = rulesHeard.value;
  useEffect(() => {
    // A teammate's change comes in here too. Several in a row are read once.
    const t = setTimeout(() => { setFailed(false); readRules(scope).then((r) => { if (live.current) setRead(r); }, () => { if (live.current) setFailed(true); }); }, read ? 300 : 0);
    return () => clearTimeout(t);
  }, [turn, heard]);
  // "Show rules" on a notice, while it is open already. A rule somebody is writing stays.
  useEffect(() => { if (!did) return; setTab("did"); setTaking(false); setForm((f) => (f && sameDraft(f.draft, f.from) ? null : f)); }, [it]);
  useEffect(() => { if (go.current && box.current) { const el = (box.current.closest("[role=dialog]") ?? box.current).querySelector<HTMLElement>(go.current); if (el) { go.current = ""; el.focus(); } } });

  // A rule taken out fades where it stood and the others close up; the other tab settles.
  const tabs = useRef<HTMLDivElement>(null);
  useRowMotion(box, read && !form && !taking && tab === "rules" ? read.rules.map((r) => r.id) : undefined);
  useSettleBelow(tabs, tab);

  /** Do something to the rules, and show them as they are then. */
  const act = async (what: () => Promise<Kept | undefined>, said: string, then: string) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const kept = await what();
      if (said) toast(said, kept ? { action: "Undo", undo: true, onAction: () => { void undoRule(scope, kept).then(again); } } : {});
      await again();
      if (live.current) { go.current = kept ? then.replace("$", kept.id) : then; setForm(null); }
    } catch (e) {
      const r = await again();
      if (!live.current) { toast((e as Error).message, { icon: "warn" }); return; }
      // What is there now comes first, so that the next save goes over that. A rule that was taken out is saved as a new one.
      if (r && form?.was) setForm({ ...form, was: r.rules.find((x) => x.id === form.was?.id) ?? null });
      setError((e as Error).message);
    } finally { if (live.current) setBusy(false); }
  };
  const write = (was: Rule | null, draft: Draft) => {
    // Without the tasks the form still works: it offers the label the rule has, and says nothing of what is there.
    setFound(null); setToo(false); readBoard(scope).then((b) => { if (live.current) setBoard(b); }, () => undefined);
    setError(undefined); go.current = ".rules-when select"; setForm({ was, from: draft, draft });
  };
  const back = () => { setError(undefined); go.current = form?.was ? `[data-rule="${form.was.id}"] h3` : FIRST; setForm(null); };

  if (taking && read) return <RulesTake scope={scope} place={read.place} have={read.rules} onBack={() => { go.current = ".rules-from"; setTaking(false); }} onClose={closeRules} onTaken={again} />;
  if (form && read) {
    const all = choices(read.place, form.was), made = ruleOf(form.draft, all), here = made && found?.what === JSON.stringify(made) ? found.tasks : [], changed = !sameDraft(form.draft, form.from);
    const away = made && waitsFor(made, read.place.made), lack = made && !form.was ? missingIn(made, all) : null;
    const inWords = made ? `${ruleWords(withNames(made, all))}.` : "Fill in what is missing, and the rule stands here in words.";
    return (
      <Dialog class="rules" title={form.was ? "Change this rule" : `A rule for ${place}`} width={600} typed={changed} onClose={busy ? undefined : closeRules} footer={<>
        <Button onClick={back} disabled={busy}>Back</Button>
        <Button kind="primary" disabled={busy || !made || !!lack || (!!form.was && !changed && !(too && here.length))} onClick={() => made && void act(async () => { const kept = await keepRule(scope, made, form.was); if (too && here.length) void doForThese(scope, kept.id, here); return kept; }, form.was ? "Rule changed" : onFor(made.when), `[data-rule="$"] h3`)}>{busy ? "Saving…" : "Save rule"}</Button>
      </>}>
        <div ref={box}>
          <Form board={board} draft={form.draft} place={all} busy={busy} me={scope.self?.id ?? ""} onChange={(draft) => { setForm({ ...form, draft }); setError(undefined); if (startOf(draft) !== startOf(form.draft)) setToo(false); }} />
          <p class="rules-says">{inWords}</p>
          {lack && <p class="rules-hint">{lack}</p>}
          {away && <p class="rules-hint">{waits(away)}</p>}
          {/* Heard once a name is typed, not again for each of its letters. The box below comes a moment later, so it is told as well. */}
          <SaidWhenSettled text={made && here.length ? `${inWords} Below, you can have it done once for ${alreadyWords(made, here.length)}.` : inWords} />
          {made && !read.off && form.was?.on !== false && <Already scope={scope} rule={made} was={form.was} board={board} place={all} runs={read.runs} busy={busy} found={here} on={too} onFound={setFound} onChange={setToo} />}
          {form.was && <Button class="rules-out" size="sm" kind="ghost" icon="trash" disabled={busy} onClick={() => void act(() => dropRule(scope, form.was as Rule), "Rule taken out. What it did stays", FIRST)}>Take this rule out</Button>}
        </div>
        <ErrorNote error={error} />
      </Dialog>
    );
  }
  const full = (read?.rules.length ?? 0) >= RULES_MAX;
  const more = read ? ideas(read.place, read.rules.filter((r) => !r.newer)) : [];
  const from = may && !full && placesNear(scope).length > 0 && <Button class="rules-out rules-from" size="sm" kind="ghost" icon="copy" disabled={busy} onClick={() => { setError(undefined); setTaking(true); }}>Use rules from another place…</Button>;
  return (
    <Dialog class="rules" title={`Team rules in ${place}`} sub="When one thing happens here, Mini does the next by itself." width={600} onClose={busy ? undefined : closeRules} footer={<>
      <Button onClick={closeRules} disabled={busy}>Close</Button>
      {may && read && !failed && tab === "rules" && <Button class="rules-add" kind="primary" icon="plus" disabled={busy || full} title={full ? `${RULES_MAX} rules are the most in one place` : undefined} onClick={() => write(null, newDraft())}>Add a rule</Button>}
    </>}>
      {!read ? (failed
        ? <Empty icon="warn" title="Mini could not read the rules" sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
        : <Waiting class="rules-wait" role="status" aria-label={`Reading the rules in ${place}`}><Skeleton width="80%" /><Skeleton /><Skeleton width="60%" /></Waiting>
      ) : <div ref={box} class="rules-box">
        {(read.rules.length > 0 || read.runs.length > 0) && <div ref={tabs} class="rules-tabs"><Segmented label="Team rules" items={[{ value: "rules", label: "Rules" }, { value: "did", label: "What they did" }]} value={tab} onChange={setTab} /></div>}
        {tab === "did" && (read.rules.length > 0 || read.runs.length > 0)
          ? <Did scope={scope} runs={read.runs} busy={busy} onUndo={(r) => void act(async () => { toast(await undoRun(scope, r)); return undefined; }, "", `[data-run="${r.id}"] h3`)} />
          : <>
            {read.rules.length > 0 ? (
              <ul class="rules-list" aria-label="Rules">{read.rules.map((r) => <One key={r.id} rule={r} place={read.place} last={read.runs.find((x) => x.rule === r.id)} me={scope.self?.id ?? ""} may={may} busy={busy}
                onTurn={(on) => void act(() => turnRule(scope, r, on), on ? onFor(r.when) : "The rule is off for everybody", `[data-rule="$"] [role=switch]`)} onChange={() => write(r, draftOf(r))} />)}</ul>
            ) : may ? (
              <div class="rules-none">
                <p>No rules here yet. Start from one of these, or add your own.</p>
                <Ideas ideas={ideas(read.place)} onPick={(d) => write(null, d)} />
              </div>
            ) : <Empty icon="zap" title="No rules here yet" sub="Nothing happens by itself in this place." />}
            {read.rules.length > 0 && may && !full && more.length > 0 && <MoreIdeas ideas={more} busy={busy} onPick={(d) => write(null, d)} />}
            {from}
            {may ? read.rules.length > 0 && <Checkbox checked={!read.off} disabled={busy} label="Run these rules for what I do" sub="A rule runs in your Mini and as you, so it does only what you may do yourself." onChange={(on) => void act(async () => { await rulesForMe(scope, on); return undefined; }, "", ".rules-box > .mini-check input")} />
              : <LookOnly scope={scope}>{`People who can change this ${word} set its rules. Nothing runs for what you do.`}</LookOnly>}
          </>}
        <ErrorNote error={error} />
      </div>}
    </Dialog>
  );
}

type Idea = ReturnType<typeof ideas>[number];
/** The line under what starts a rule (when it runs, and for whom), heard with that choice. */
const START_SAYS = "rules-start-says";
const IDEAS_SHOWN = 5;
/** Rules many teams want, a few at first. `focus`: they came because of a press, so the keyboard goes to the first. */
function Ideas({ ideas: all, focus, onPick }: { ideas: Idea[]; focus?: boolean; onPick: (d: Draft) => void }) {
  const [every, setEvery] = useState(false), at = useRef<HTMLUListElement>(null), rest = all.length - IDEAS_SHOWN;
  useEffect(() => { if (focus || every) at.current?.querySelectorAll<HTMLElement>("button")[every ? IDEAS_SHOWN : 0]?.focus(); }, [every]);
  useMakesRoom(at, every ? "all" : "some", `:scope > :nth-child(n + ${IDEAS_SHOWN + 1})`);
  return <>
    <ul ref={at} class="rules-ideas" aria-label="Rules to start from">{(every ? all : all.slice(0, IDEAS_SHOWN)).map((i) => <li key={i.title}><ListRow size="lg" wrap icon="zap" title={i.title} sub={i.sub} onClick={() => onPick(i.draft)} /></li>)}</ul>
    {!every && rest > 0 && <Button class="rules-out rules-from" size="sm" kind="ghost" onClick={() => setEvery(true)}>Show {rest} more</Button>}
  </>;
}
/** A team that has rules asks for ideas: they are not in the way of its own. */
function MoreIdeas({ ideas: all, busy, onPick }: { ideas: Idea[]; busy: boolean; onPick: (d: Draft) => void }) {
  const [open, setOpen] = useState(false);
  return open ? <div class="rules-none"><p>Start from one of these. You can change it before you save it.</p><Ideas ideas={all} focus onPick={onPick} /></div>
    : <Button class="rules-out rules-from" size="sm" kind="ghost" icon="zap" disabled={busy} onClick={() => setOpen(true)}>Ideas for more rules…</Button>;
}

/** Which tasks a rule is for: with another start, a tick for the ones it had is no word for these. */
const startOf = (d: Draft): string => JSON.stringify([d.on, d.column, d.still, d.label]);
/** What is so already. A rule is for what comes after it, so doing it for these too is for whoever saves it to say. */
function Already({ scope, rule, was, board, place, runs, busy, found, on, onFound, onChange }: { scope: CollabScope; rule: RuleWords; was: Rule | null; board: unknown; place: Place; runs: readonly Run[]; busy: boolean; found: readonly Found[]; on: boolean; onFound: (f: { what: string; tasks: Found[] }) => void; onChange: (on: boolean) => void }) {
  const said = useRef(new Map<string, Promise<number>>()), what = JSON.stringify(rule);
  useEffect(() => {
    let live = true;
    const ask = (id: string) => { const had = said.current.get(id) ?? saidOn(scope, id); said.current.set(id, had); return had; };
    already(rule, idFor(rule, was), board, place, runs, ask).then((tasks) => { if (live) onFound({ what, tasks }); }, () => undefined);
    return () => { live = false; };
  }, [what, board]);
  if (!found.length) return null;
  const names = found.slice(0, NOW_MAX).map((f) => `“${f.title}”`), more = names.length - 3;
  return <Checkbox checked={on} disabled={busy} label={`Do this once for ${alreadyWords(rule, found.length)}`} sub={`${more > 1 ? `${names.slice(0, 3).join(", ")} and ${more} more` : new Intl.ListFormat("en").format(names)}. Without this, the rule leaves ${found.length === 1 ? "it" : "them"} as ${found.length === 1 ? "it is" : "they are"}.`} onChange={onChange} />;
}

function One({ rule, place, last, me, may, busy, onTurn, onChange }: { rule: Rule; place: Place; last?: Run; me: string; may: boolean; busy: boolean; onTurn: (on: boolean) => void; onChange: () => void }) {
  const words = rule.newer ? "A rule from a newer Mini" : ruleWords(withNames(rule, place)), still = rule.newer ? null : missingIn({ when: rule.when, does: [] }, place), gone = still ?? (rule.newer ? null : missingIn(rule, place)), away = rule.newer ? null : waitsFor(rule, place.made);
  // Who added it is what the rule says; who changed it last is what the Portal says.
  const changed = rule.changedBy === rule.by.id ? "" : rule.changedBy === me ? "you" : place.people.find((p) => p.id === rule.changedBy)?.name ?? "somebody who has left";
  return (
    <li class="rules-one" data-flip-key={rule.id} data-rule={rule.id} data-off={rule.on ? undefined : ""}>
      <div class="rules-words">
        <h3 tabIndex={-1}>{words}</h3>
        {may ? <Toggle on={rule.on} label={`${words}: ${rule.on ? "on" : "off"}`} disabled={busy} onChange={onTurn} /> : <span class="rules-state">{rule.on ? "On" : "Off"}</span>}
      </div>
      <p>{rule.by.id && rule.by.id === me ? "You added this" : `Added by ${place.people.find((p) => p.id === rule.by.id)?.name ?? rule.by.name}`}{changed ? `, last changed by ${changed}` : ""}{last ? `. Last ran ${agoInline(last.at)}` : ""}{rule.on && rule.when.on === "time" ? `. Next on ${firstDay(rule.when)}` : ""}</p>
      {rule.newer && <p>It does not run in this Mini until you update it.</p>}
      {away && <p>{waits(away)}</p>}
      {gone && <p class="rules-gone">{gone} {still ? "This rule does nothing now." : "That part does not go through."}</p>}
      {may && !rule.newer && <div class="rules-acts"><Button size="sm" kind="ghost" label={`Change the rule: ${words}`} disabled={busy} onClick={onChange}>Change</Button></div>}
    </li>
  );
}

/** What can be done about a run: see the task it added and the look back it started, and take it all back. */
function Acts({ run, scope, children }: { run: Run; scope: CollabScope; children: ComponentChildren }) {
  const made = (kind: "look" | "task" | "ask") => (run.state === "undone" ? undefined : run.steps.map((s) => s.back).find((b) => b?.kind === kind) as { id: string } | undefined)?.id, added = run.state === "undone" ? undefined : run.steps.map((s) => s.back).find((b) => b?.kind === "record"), look = made("look"), task = made("task"), ask = made("ask");
  return look || task || ask || added || children ? <div class="rules-acts">
    {look && <Button size="sm" kind="ghost" onClick={() => { closeRules(); openLooks(scope, { at: look }); }}>Open the look back</Button>}
    {ask && <Button size="sm" kind="ghost" onClick={() => { closeRules(); openPolls(scope, { at: ask }); }}>Open the question</Button>}
    {task && <Button size="sm" kind="ghost" onClick={() => openOr({ app: TEAMBOARD_APP, key: task }, "The task", scope)}>Open the task</Button>}
    {added?.kind === "record" && <Button size="sm" kind="ghost" onClick={() => openOr(added, "What it added", scope)}>Open what it added</Button>}
    {children}
  </div> : null;
}

/** Go to an item a run names, or say that it cannot be reached. */
function openOr(it: { app: string; key: string }, name: string, scope: CollabScope): void {
  if (openItemOf({ appId: it.app, key: it.key }, scope)) { closeRules(); focusFrontView(); } else toast(`${name} could not be opened here`, { icon: "warn" });
}

/** What the rule ran for: an item in an app, or the team's own goal or poll. */
function openIt(r: Run, scope: CollabScope): void {
  if (r.day === "closed") { closeRules(); openPolls(scope, { at: r.item.key }); }
  else if (r.day === "reached") { closeRules(); openGoals(scope, r.item.key.replace(/^goal:/, "")); }
  else openOr(r.item, `“${r.item.title}”`, scope);
}

const SHOWN = 20;
function Did({ scope, runs, busy, onUndo }: { scope: CollabScope; runs: readonly Run[]; busy: boolean; onUndo: (r: Run) => void }) {
  const [all, setAll] = useState(false), me = scope.self?.id;
  if (!runs.length) return <Empty icon="history" title="No rule has done anything yet" sub="What each one does is listed here, for everybody." />;
  const how = (r: Run): string => (r.asked ? `It was there before the rule. ${r.who.id === me ? "You" : r.who.name} had the rule see to it` : r.day === "time" || r.day === "free" || aboutTeam(r.day) ? `${r.day === "free" ? "Nobody had it. The rule" : "It"} ran in ${r.who.id === me ? "your" : `${r.who.name}’s`} Mini` : r.day ? `${r.day === "still" ? "Nothing happened to it" : `It was ${r.day === "late" ? "late" : "due soon"}`}, and ${r.who.id === me ? "you" : r.who.name} had it. The rule ran` : r.who.id === me ? "You set it off" : `${r.who.name} set it off`);
  return <>
    <ul class="rules-list" aria-label="What the rules did">{(all ? runs : runs.slice(0, SHOWN)).map((r) => (
      <li key={r.id} class="rules-one" data-run={r.id} data-off={r.state === "undone" ? "" : undefined}>
        <h3 tabIndex={-1}>{r.day === "time" || r.day === "joined" ? r.item.title : <Button class="rules-item" kind="ghost" size="sm" onClick={() => openIt(r, scope)}>{r.item.title}</Button>}</h3>
        <ul class="rules-steps">{r.steps.map((s) => <li key={s.words} data-not={s.ok ? undefined : ""}>{s.words}</li>)}</ul>
        {r.state === "doing" && <p>Began, and did not say how it went</p>}
        <p title={r.words}>{r.state === "undone" ? "Taken back. " : ""}{how(r)} {agoInline(r.at)}</p>
        <Acts run={r} scope={scope}>
          {r.who.id === me && scope.capabilities.canWrite && undoable(r) && <Button size="sm" kind="ghost" icon="undo" label={`Take back what the rule did for “${r.item.title}”`} disabled={busy} onClick={() => onUndo(r)}>Take it back</Button>}
        </Acts>
      </li>
    ))}</ul>
    {!all && runs.length > SHOWN && <Button class="rules-out" size="sm" kind="ghost" onClick={() => setAll(true)}>Show {runs.length - SHOWN} more</Button>}
  </>;
}

const WHEN: { name: string; of: { value: On; label: string }[] }[] = [
  { name: "A task", of: [{ value: "done", label: "A task is finished" }, { value: "all", label: "All tasks of a milestone or label are finished" }, { value: "moved", label: "A task is moved to a column" }, { value: "added", label: "A task is added" }, { value: "given", label: "A task is given to somebody" }] },
  { name: "Time passes", of: [{ value: "soon", label: "A task is due soon" }, { value: "late", label: "A task is late" }, { value: "still", label: "Nothing happens to a task for some days" }, { value: "free", label: "Nobody takes a task for some days" }, { value: "time", label: "A day comes, such as every Monday" }] },
  { name: "Your team", of: [{ value: "joined", label: "Somebody joins" }, { value: "reached", label: "A goal is reached" }, { value: "closed", label: "A poll closes" }, { value: "row", label: "A row is added to a table" }] },
  { name: "Anything your team shares", of: [{ value: "kept", label: "Something is put on the team shelf" }, { value: "handed", label: "Something is handed to somebody" }, { value: "good", label: "Somebody says it looks good" }, { value: "changes", label: "Somebody asks for changes" }, { value: "decided", label: "Something is decided in a discussion" }, { value: "settled", label: "A discussion is resolved" }] },
];
/** Only where an app made in Builder shares its records with the whole workspace: anybody else has nothing to choose there. */
const WHEN_RECORD: (typeof WHEN)[number] = { name: "Your team’s own apps", of: [{ value: "record", label: "A record is added or changed in an app" }] };
const THEN: { value: Do; label: string }[] = [
  { value: "task", label: "Add a task" }, { value: "say", label: "Write a comment on it" }, { value: "give", label: "Give it to somebody" }, { value: "move", label: "Move it to a column" }, { value: "label", label: "Add a label" }, { value: "due", label: "Make it due" }, { value: "hand", label: "Hand it to somebody" }, { value: "shelf", label: "Put it on the team shelf" }, { value: "look", label: "Start a look back" }, { value: "ask", label: "Ask everybody a question" },
  { value: "note", label: "Start a note" }, { value: "event", label: "Put a time on the Schedule" },
  { value: "record", label: "Add a record in an app" }, { value: "set", label: "Change the record in its app" }, { value: "other", label: "Change the record that goes with it in another app" },
];
type Option = { value: string; label: string };
const need = (value: string, options: Option[], ask: string): Option[] => (options.some((o) => o.value === value) ? options : [{ value, label: ask }, ...options]);

/** Which day starts the rule, and when that is next. */
function EachDay({ draft, busy, onChange }: { draft: Draft; busy: boolean; onChange: (d: Draft) => void }) {
  const { now, options } = eachDays(draft), each = eachOf(draft);
  return <>
    <Select ariaLabel="How often" value={draft.each} options={EACH} disabled={busy} onChange={(v) => onChange({ ...draft, each: v })} />
    {options.length > 0 && <Select ariaLabel="On which day" value={now} options={options} disabled={busy} onChange={(v) => onChange({ ...draft, day: { ...draft.day, [draft.each]: v } })} />}
    <p class="rules-hint" id={START_SAYS}>{each ? `First on ${firstDay(each)}. ` : ""}The first Mini of your team that is open that day sees to it, once for everybody.{draft.each === "month" && Number(now) > 28 && Number(now) < 31 ? " A shorter month has it on its last day." : ""}</p>
  </>;
}

function Form({ board, draft, place, busy, me, onChange }: { board: unknown; draft: Draft; place: Place; busy: boolean; me: string; onChange: (d: Draft) => void }) {
  const people: Option[] = place.people.map((p) => ({ value: p.id, label: p.id === me ? `${p.name} (you)` : listed(place, p) }));
  // Finishing a task is a person's to say: a rule cannot move one there, and "is finished" is what starts one.
  const columns = (has: string): Option[] => place.columns.filter((c) => c.id !== place.done || c.id === has).map((c) => ({ value: c.id, label: listed(place, c) }));
  const step = (key: number, to: Partial<StepDraft>) => onChange({ ...draft, steps: draft.steps.map((s) => (s.key === key ? { ...s, ...to, ...("do" in to || "for" in to ? { wanted: undefined } : {}) } : s)) });
  const labels = labelsOf(board);
  const tables = tableChoices(place), under = underChoices(place, draft.table);
  const sets = setChoices(place, labels, draft.label);
  const made = !!place.made?.length, whenAll = (made && place.whole) || draft.on === "record" ? [...WHEN, WHEN_RECORD] : WHEN;
  const mayDo = (kind: Do, now: Do): boolean => stepsFor(draft.on).includes(kind) && (kind === now || (kind === "record" ? made && !!place.whole : kind === "other" ? !waitsForLine(draft.what) && otherTables(place.made, draft.records).length > 0 : kind !== "set" || made));
  const whoever = startsByDay(draft.on) ? "Whoever has it" : draft.on === "closed" ? "Whoever asked" : draft.on === "joined" ? "Whoever joined" : draft.on === "row" ? "Whoever wrote it" : "Whoever did it";
  const list = useRef<HTMLOListElement>(null), [focus, setFocus] = useState<number | null>(null);
  // Another step comes in under the ones there are, one taken out fades, and what a step asks for pushes the next ones down.
  useRowMotion(list, draft.steps.map((s) => String(s.key)), { selector: "li[data-step]", layout: [draft.on, ...draft.steps.map((s) => s.do)].join() });
  useEffect(() => { if (focus !== null) { list.current?.querySelector<HTMLElement>(`[data-step="${focus}"] select`)?.focus(); setFocus(null); } }, [focus]);
  return (
    <div class="rules-form">
      <fieldset class="rules-when" disabled={busy}>
        <legend>When</legend>
        <select class="inp" aria-label="What starts the rule" aria-describedby={START_SAYS} value={draft.on} disabled={busy} onChange={(e) => { const on = e.currentTarget.value as On, to = withOn(draft, on); onChange(on === "record" && !to.records ? withTable(to, place) : to); }}>
          {whenAll.map((w) => <optgroup key={w.name} label={w.name}>{w.of.filter((o) => o.value !== "row" || tables.length > 0 || draft.on === "row").map((o) => <option key={o.value} value={o.value} selected={o.value === draft.on}>{o.label}</option>)}</optgroup>)}
        </select>
        {(draft.on === "moved" || isStanding(draft.on)) && <Select ariaLabel="Which column" value={draft.column} options={need(draft.column, columns(draft.column), "Choose a column")} disabled={busy} onChange={(column) => onChange({ ...draft, column })} />}
        {isStanding(draft.on) && <Select ariaLabel="For how long" value={draft.still} options={stillChoices(draft.still)} disabled={busy} onChange={(still) => onChange({ ...draft, still })} />}
        {(draft.on === "given" || draft.on === "handed") && <Select ariaLabel={draft.on === "given" ? "Given to whom" : "Handed to whom"} value={draft.who} options={[{ value: "", label: "Anybody" }, ...people]} disabled={busy} onChange={(who) => onChange({ ...draft, who })} />}
        {draft.on === "time" && <EachDay draft={draft} busy={busy} onChange={onChange} />}
        {draft.on === "all" && (sets.length
          ? <Select ariaLabel="Which tasks" value={setOf(draft)} options={need(setOf(draft), sets, "Choose a milestone or a label")} disabled={busy} onChange={(v) => onChange(withSet(draft, v))} />
          : <p class="rules-hint" id={START_SAYS}>Give the tasks a label or a milestone on the Board first. Then choose it here.</p>)}
        {draft.on === "all" && sets.length > 0 && <p class="rules-hint" id={START_SAYS}>It runs when somebody finishes the last one that is still open.</p>}
        {draft.on !== "all" && startsWithTask(draft.on) && (labels.length > 0 || draft.label) && <Select ariaLabel="Which tasks" value={draft.label} options={labelChoices(labels, draft.label)} disabled={busy} onChange={(label) => onChange({ ...draft, label })} />}
        {draft.on === "record" && <RecordWhenFields draft={draft} place={place} busy={busy} says={START_SAYS} onChange={onChange} />}
        {draft.on !== "record" && draft.on !== "time" && !aboutTeam(draft.on) && !startsWithTask(draft.on) && ((place.apps?.length ?? 0) > 1 || draft.app) && <Select ariaLabel="In which app" value={draft.app} options={appChoices(place)} disabled={busy} onChange={(app) => onChange({ ...draft, app })} />}
        {draft.on === "free" && <p class="rules-hint" id={START_SAYS}>The first Mini of your team that is open then sees to it. When somebody changes the task, the days start again. A comment does not count.</p>}
        {draft.on === "joined" && <p class="rules-hint" id={START_SAYS}>It runs once for each person who is added here from now on. Somebody who may only look is left alone.</p>}
        {draft.on === "row" && <>
          <Select ariaLabel="Which table" value={draft.table} options={need(draft.table, tables, "Choose a table")} disabled={busy} onChange={(table) => onChange({ ...draft, table, under: "", says: "" })} />
          {draft.table && <Select ariaLabel="Which rows" value={draft.under} options={under} disabled={busy} onChange={(v) => onChange({ ...draft, under: v })} />}
          {draft.under && <Field ariaLabel="What it says there" placeholder="Paid" value={draft.says} disabled={busy} onInput={(v) => onChange({ ...draft, says: typedSays(v) })} />}
          <p class="rules-hint" id={START_SAYS}>It runs once for each row, about a minute after {draft.under ? "it says so" : "somebody wrote it"}. More than ten rows at once count as brought in from elsewhere, and are left alone.</p>
        </>}
        {draft.on === "reached" && <p class="rules-hint" id={START_SAYS}>It runs once for each goal somebody says is reached, for the whole team.</p>}
        {draft.on === "closed" && <p class="rules-hint" id={START_SAYS}>It runs once when a poll closes, by hand or by itself, and says what most people picked. A poll nobody answered is left alone, and so is one that a rule asked.</p>}
        {startsByDay(draft.on) && <p class="rules-hint" id={START_SAYS}>The Mini of whoever has the task sees to it{draft.on === "late" ? ", once the day it was due has passed" : draft.on === "soon" ? ", from the day before it is due" : ". When somebody changes the task or writes on it, the days start again"}. A task nobody has is left alone.</p>}
      </fieldset>
      <fieldset class="rules-then" disabled={busy}>
        <legend>Do this</legend>
        <ol ref={list}>{draft.steps.map((s, i) => {
          const n = draft.steps.length > 1 ? `, step ${i + 1}` : "";
          return (
            <li key={s.key} data-flip-key={String(s.key)} data-step={s.key}>
              <div class="rules-kind">
                <Select ariaLabel={`What the rule does${n}`} value={s.do} options={THEN.filter((o) => mayDo(o.value, s.do))} disabled={busy} onChange={(kind) => step(s.key, { do: kind, ...(kind !== s.do && (kind === "record" || kind === "set") ? { sets: [], table: "" } : kind !== s.do && kind === "other" ? firstOther(place.made, draft.records) : {}) })} />
                {draft.steps.length > 1 && <IconButton icon="x" label={`Take out step ${i + 1}`} disabled={busy} onClick={() => { onChange({ ...draft, steps: draft.steps.filter((x) => x.key !== s.key) }); setFocus((draft.steps[i + 1] ?? draft.steps[i - 1])?.key ?? null); }} />}
              </div>
              {s.do === "task" && <>
                <Field ariaLabel={`Name of the new task${n}`} placeholder={draft.on === "time" ? "Plan the week" : draft.on === "reached" ? "Tell everybody" : draft.on === "closed" ? "Carry out" : draft.on === "joined" ? "Read how we work" : draft.on === "row" ? "See to it" : "Check it"} value={s.title} disabled={busy} onInput={(v) => step(s.key, { title: typedTitle(v) })} />
                <div class="rules-pair">
                  <Select label="For" value={s.for} options={need(s.for, [{ value: "none", label: "Nobody yet" }, ...(forNobody(draft.on) ? [] : [{ value: "who", label: whoever }]), ...people], "Choose somebody")} disabled={busy} onChange={(v) => step(s.key, { for: v })} />
                  <Select label="Due" value={s.days} options={dayChoices(s.days)} disabled={busy} onChange={(days) => step(s.key, { days })} />
                </div>
                {place.needs && <p class="rules-hint">{askedOfNew(place.needs)} Whoever looks after the Board can give it something to start with.</p>}
              </>}
              {s.do === "say" && <>
                <Field ariaLabel={`The comment${n}`} placeholder="This is ready for you to look at" value={s.text} disabled={busy} onInput={(v) => step(s.key, { text: typedText(v) })} />
                <Select ariaLabel={`Whom to tell${n}`} value={s.to} options={need(s.to, [{ value: "", label: "Tell nobody in particular" }, ...people.map((p) => ({ ...p, label: `Tell ${p.label}` }))], "Choose who to tell")} disabled={busy} onChange={(to) => step(s.key, { to })} />
              </>}
              {s.do === "label" && <Field ariaLabel={`The label${n}`} placeholder="Needs a look" value={s.label} disabled={busy} onInput={(v) => step(s.key, { label: typedLabel(v) })} />}
              {s.do === "due" && <>
                <Select ariaLabel={`When it is due${n}`} value={s.days || "1"} options={dayChoices(s.days || "1").filter((d) => d.value)} disabled={busy} onChange={(days) => step(s.key, { days })} />
                <p class="rules-hint">A task that has a day keeps it.</p>
              </>}
              {s.do === "look" && <p class="rules-hint">Everybody here is asked what went well, what was hard, and what to change.</p>}
              {s.do === "ask" && <>
                <Field ariaLabel={`The question${n}`} placeholder="How did this week go?" value={s.text} disabled={busy} onInput={(v) => step(s.key, { text: typedQuestion(v) })} />
                <AnswerFields answers={s.answers} readOnly={busy} onChange={(answers) => step(s.key, { answers })} />
                <Select ariaLabel={`How long it takes answers${n}`} value={askDays(s.days)} options={askChoices(s.days)} disabled={busy} onChange={(days) => step(s.key, { days })} />
                <p class="rules-hint">{askWrong(s) || "Everybody here sees it on Home and in their inbox, and who picked what."}</p>
              </>}
              {s.do === "note" && <Field ariaLabel={`Name of the note${n}`} placeholder="Notes on" value={s.title} disabled={busy} onInput={(v) => step(s.key, { title: typedTitle(v) })} />}
              {s.do === "event" && <>
                <Field ariaLabel={`Name of the event${n}`} placeholder="Look at it together" value={s.title} disabled={busy} onInput={(v) => step(s.key, { title: typedTitle(v) })} />
                <div class="rules-pair">
                  <Select label="Day" value={eventDay(s.days)} options={dayChoices(eventDay(s.days)).filter((d) => Number(d.value) > 0)} disabled={busy} onChange={(days) => step(s.key, { days })} />
                  <Select label="Time" value={s.at} options={hourChoices(s.at)} disabled={busy} onChange={(at) => step(s.key, { at })} />
                </div>
                <p class="rules-hint">By the clock of whoever’s Mini does this. Others see it in their own time.</p>
              </>}
              {(s.do === "record" || s.do === "set") && <RecordStepFields draft={draft} s={s} n={n} place={place} people={people} nobody={forNobody(draft.on)} who={whoever} busy={busy} onChange={(to) => step(s.key, to)} />}
              {s.do === "other" && <OtherStepFields draft={draft} s={s} n={n} place={place} people={people} who={whoever} busy={busy} onChange={(to) => step(s.key, to)} />}
              {(s.do === "give" || s.do === "hand") && <Select ariaLabel={`Who gets it${n}`} value={s.to} options={need(s.to, people, "Choose somebody")} disabled={busy} onChange={(to) => step(s.key, { to })} />}
              {s.do === "move" && <Select ariaLabel={`Which column it goes to${n}`} value={s.column} options={need(s.column, columns(s.column), "Choose a column")} disabled={busy} onChange={(column) => step(s.key, { column })} />}
            </li>
          );
        })}</ol>
        {maySay(draft) && <Button class="rules-out" size="sm" kind="ghost" icon="plus" disabled={busy} onClick={() => { const s = newStep(stepsFor(draft.on).includes("say") ? "say" : "task"); onChange({ ...draft, steps: [...draft.steps, s] }); setFocus(s.key); }}>And then…</Button>}
      </fieldset>
    </div>
  );
}
