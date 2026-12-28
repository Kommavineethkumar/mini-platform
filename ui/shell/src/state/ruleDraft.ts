// A rule while it is being written (frame/RulesDialog.tsx): what the fields hold, and the rule they make. Pure.
import type { CoreEntry } from "@mini/types/coreRoom";
import { ID, actor } from "@mini/types/discussionIndex";
import * as MINI from "@mini/types/appIds";
import { MONTH_END, dayAfter, dayLong, dayOfWeek, dayPlus, dayShort, nth, parseEach, weekday, type Each } from "@mini/types/ruleDays";
import { QUESTION_MAX, readyQuestion } from "@mini/types/itemQuestion";
import { ASK_DAYS_MAX, DAYS_MAX, LABEL_MAX, SAYS_MAX, SAY_MAX, STEPS_MAX, STILL_MAX, TITLE_MAX, cleanRule, clock, hasLabel, ruleLine, startsWithTask, stepPeople, stepsFor, aboutTeam, forNobody, isStanding, whenApp, whenColumn, whenLabel, whenMilestone, whenPerson, whenTable, whenWords, type Actor, type App, type Column, type Do, type For, type Milestone, type On, type RuleWords, type Table, type When } from "@mini/types/teamRules";
import { firstWhat, stepDraft, stepOf, tableAt, tableId, waitsForLine, whenDraft, whenOf, withTables, type SetDraft } from "./ruleRecordDraft";
import { NO_OTHER, otherDraft, otherOf, stockIdea, stockTable, withOthers, type OtherDraft } from "./ruleOtherDraft";
import type { TableHere } from "@mini/types/ruleRecords";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** What a rule can name: the board's columns, the one finished tasks are in, the people a task can be given to, the apps whose items a team shares, and its milestones, the open ones first. */
export interface Place { columns: Column[]; done: string | null; people: Actor[]; apps?: App[]; /** Not there: they could not be read. */ milestones?: Milestone[]; /** The tables it shares, by name. Not there: they could not be read. */ tables?: Table[]; /** The tables that apps made in Builder share with the workspace. Not there: they could not be read. */ made?: TableHere[]; /** The whole workspace, and not a project in it: what is added to such an app is everybody's. */ whole?: boolean; /** What every new task has to have, by name, where the board fills in nothing by itself. */ needs?: string[]; /** The ids of those only a rule still names. */ gone?: string[] }
/** The apps that say which item a view shows (`mini.shared.show`), so that it can be discussed, handed on and kept. The ones a rule leaves are not here. */
const SHARES: ReadonlySet<string> = new Set([
  MINI.agent, MINI.articles, MINI.belongings, MINI.bills, MINI.browser, MINI.builder, MINI.canvas, MINI.checkin, MINI.chores, MINI.cookbook, MINI.creative, MINI.editor, MINI.files, MINI.flashcards,
  MINI.habits, MINI.moldable, MINI.notes, MINI.reader, MINI.recipes, MINI.schedule, MINI.sharedcosts, MINI.tables, MINI.teamboard, MINI.trips, MINI.voice,
]);
/** Those this person has, by name. */
export const appsOf = (all: readonly App[]): App[] => all.filter((a) => SHARES.has(a.id)).map((a) => ({ id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name));
/** The board as the Portal answers it to whoever is looking. */
export function placeOf(raw: unknown): Place {
  const r = isObj(raw) ? raw : {}, b = isObj(r.board) ? r.board : {}, flow = isObj(b.reviewWorkflow) ? b.reviewWorkflow : {};
  const columns = (Array.isArray(b.columns) ? b.columns : []).flatMap((c): Column[] => (isObj(c) && typeof c.id === "string" && c.id ? [{ id: c.id, name: ruleLine(c.name, 80) || "A column" }] : []));
  const people = (Array.isArray(r.people) ? r.people : []).flatMap((p) => (isObj(p) && typeof p.id === "string" && ID.test(p.id) ? actor(p.id, p.name || p.email) ?? [] : []));
  const needs = (Array.isArray(b.fields) ? b.fields : []).filter(isObj).filter((f) => f.required === true && f.hidden !== true && (f.default ?? null) === null).map((f) => ruleLine(f.name, 80) || "a field");
  return { columns, ...(needs.length ? { needs } : {}), done: typeof flow.doneColumn === "string" ? flow.doneColumn : columns.at(-1)?.id ?? null, people };
}

export type { Do, On } from "@mini/types/teamRules";
/** `key` is for the list on the screen: two steps may say the same. The fields of another kind of step stay as they were, so changing the kind back loses nothing. */
export interface StepDraft { key: number; do: Do; title: string; text: string; /** "none", "who" or a person's id. */ for: string; /** A person's id, or "" for nobody. */ to: string; days: string; /** Minutes from midnight. */ at: string; column: string; label: string; /** To a question for everybody. */ answers: string[]; /** Which app's records, and what their fields get. */ table: string; sets: SetDraft[]; /** Which record of another app, by what they both say, and whether its number goes up, down or becomes something. */ match: string; how: OtherDraft["how"]; /** What was chosen, where the start the rule has now leaves no room for it. */ wanted?: { do?: Do; for?: string } }
export interface Draft { on: On; /** The column a task is moved to, or stands in. */ column: string; /** For how many days nothing happens to it, or nobody takes it. */ still: string; /** Whom it is given or handed to: "" is anybody. */ who: string; /** Only a task that has this label: "" is any task. */ label: string; /** Only an item of this app: "" is any. */ app: string; /** A set of tasks: the ones in this milestone, or "" for the ones with the label. */ milestone: string; /** A shared table a row is written in. */ table: string; /** Only when it says something under this column: "" is any row. */ under: string; /** What it says there. */ says: string; /** Which made app's records, the field that changes or "" when one is added, and what it becomes. */ records: string; what: string; value: string; /** How often a day comes, and which. */ each: Each["each"]; day: Record<Each["each"], string>; steps: StepDraft[] }

/** In a step's `to`: whom a ready-made rule tells is still to say, and the rule cannot be kept before. */
export const CHOOSE = "?";

let next = 0;
export const newStep = (kind: Do = "task"): StepDraft => ({ key: ++next, do: kind, title: "", text: "", for: "none", to: "", days: "", at: String(10 * 60), column: "", label: "", answers: ["", ""], ...NO_OTHER });
/** Monday, and the 1st. Of the days every other week it is the next Monday, which only the day itself can say (`dayOf`). */
const DAYS: Draft["day"] = { workday: "", week: "1", two: "", month: "1" };
export const newDraft = (): Draft => ({ on: "done", column: "", still: "3", who: "", label: "", app: "", milestone: "", table: "", under: "", says: "", records: "", what: "", value: "", each: "week", day: DAYS, steps: [newStep()] });

const whereOf = (r: RuleWords) => (r.when.on === "row" ? r.when.where : undefined);
export function draftOf(r: RuleWords): Draft {
  return {
    on: r.when.on, column: whenColumn(r.when)?.id ?? "", still: isStanding(r.when.on) && "days" in r.when ? String(r.when.days) : "3", who: whenPerson(r.when)?.id ?? "", label: whenLabel(r.when) ?? "", app: r.when.on === "record" ? "" : whenApp(r.when)?.id ?? "", milestone: whenMilestone(r.when)?.id ?? "", table: whenTable(r.when)?.id ?? "", under: whereOf(r)?.id ?? "", says: whereOf(r)?.is ?? "", ...(r.when.on === "record" ? whenDraft(r.when) : { records: "", what: "", value: "" }),
    each: r.when.on === "time" ? r.when.each : "week", day: r.when.on !== "time" || r.when.each === "workday" ? DAYS : { ...DAYS, [r.when.each]: r.when.each === "two" ? r.when.from : String(r.when.day) },
    steps: r.does.map((s): StepDraft => {
      const d = newStep(s.do);
      if (s.do === "task") return { ...d, title: s.title, for: typeof s.to === "string" ? s.to : s.to.id, days: s.days === undefined ? "" : String(s.days) };
      if (s.do === "say") return { ...d, text: s.text, to: s.to?.id ?? "" };
      if (s.do === "ask") return { ...d, text: s.text, answers: [...s.answers], days: String(s.days) };
      if (s.do === "give" || s.do === "hand") return { ...d, to: s.to.id };
      if (s.do === "note") return { ...d, title: s.title };
      if (s.do === "event") return { ...d, title: s.title, days: String(s.days), at: String(s.at) };
      if (s.do === "label") return { ...d, label: s.label };
      if (s.do === "due") return { ...d, days: String(s.days) };
      if (s.do === "record" || s.do === "set") return { ...d, ...stepDraft(s) };
      if (s.do === "other") return { ...d, ...otherDraft(s) };
      return s.do === "move" ? { ...d, column: s.column.id } : d;
    }),
  };
}
/** Something else starts the rule: what it did to a task it now does to any item, and what cannot be done there is a new task. What was chosen is kept, for when the start has room for it again: with the keys, a list is gone through one by one. */
export function withOn(d: Draft, on: On): Draft {
  const may = stepsFor(on), other: Partial<Record<Do, Do>> = { give: "hand", hand: "give" };
  return { ...d, on, steps: d.steps.map(({ wanted, ...now }) => {
    const s = { ...now, ...wanted }, like = other[s.do];
    // Nobody does anything when a day comes, and a new task is what most want then.
    const does = may.includes(s.do) ? s.do : like && may.includes(like) ? like : "task", whom = forNobody(on) && s.for === "who" ? "none" : s.for;
    const lost = { ...(does === s.do ? {} : { do: s.do }), ...(whom === s.for ? {} : { for: s.for }) };
    return { ...s, do: does, for: whom, ...(Object.keys(lost).length ? { wanted: lost } : {}) };
  }) };
}
/** A name in the form's lists, which say what is gone. A rule keeps the name itself: it is also read by those who know who that was. */
export const listed = (place: Pick<Place, "gone">, x: { id: string; name: string }): string => (place.gone?.includes(x.id) ? `${x.name} (gone)` : x.name);
/** Every column, person and app of the place, and those `was` names that are gone, so a rule can be opened and kept as it was. */
export function choices(place: Place, was: RuleWords | null): Place {
  const columns = [...place.columns], people = [...place.people], gone: string[] = [];
  const col = (c?: Column) => { if (c && !columns.some((x) => x.id === c.id)) { columns.push(c); gone.push(c.id); } };
  const who = (a?: Actor) => { if (a && !people.some((x) => x.id === a.id)) { people.push(a); gone.push(a.id); } };
  if (was) col(whenColumn(was.when));
  if (was) who(whenPerson(was.when));
  for (const s of was?.does ?? []) { if (s.do === "move") col(s.column); else stepPeople(s).forEach(who); }
  // An app this person does not have is still the team's.
  const app = was && was.when.on !== "record" && whenApp(was.when), apps = place.apps ?? [], m = was && whenMilestone(was.when), marks = place.milestones ?? [];
  const left = m && !marks.some((x) => x.id === m.id);
  if (left && place.milestones) gone.push(m.id);
  const table = was && whenTable(was.when), where = was && whereOf(was), tables = (place.tables ?? []).map((t): Table => {
    if (t.id !== table?.id || !where || t.columns.some((c) => c.id === where.id)) return t;
    gone.push(underKey(t.id, where.id));
    return { ...t, columns: [...t.columns, { id: where.id, name: where.name }] };
  });
  if (table && !tables.some((t) => t.id === table.id)) { tables.push({ ...table, columns: where ? [{ id: where.id, name: where.name }] : [] }); if (place.tables) gone.push(table.id); }
  return { ...place, columns, people, gone, milestones: left ? [...marks, m] : marks, tables, ...(place.made || was ? { made: withOthers(withTables(place.made ?? [], was), was) } : {}), apps: app && !apps.some((x) => x.id === app.id) ? [...apps, app] : apps };
}
/** What the fields make, or null while something is missing. */
export function ruleOf(d: Draft, place: Place): RuleWords | null {
  const col = (id: string) => place.columns.find((c) => c.id === id), who = (id: string) => place.people.find((p) => p.id === id);
  const on = d.on === "moved" ? { on: d.on, column: col(d.column) } : isStanding(d.on) ? { on: d.on, column: col(d.column), days: Number(d.still) } : d.on === "given" || d.on === "handed" ? { on: d.on, ...(d.who ? { to: who(d.who) ?? {} } : {}) } : { on: d.on };
  const table = place.tables?.find((t) => t.id === d.table), under = table?.columns.find((c) => c.id === d.under);
  const row = { on: "row", table: table && { id: table.id, name: table.name }, ...(d.under ? { where: { ...under, is: d.says } } : {}) };
  const when = d.on === "row" ? row : d.on === "record" ? whenOf(place.made, d) : d.on === "time" ? { on: d.on, ...eachOf(d) } : d.on === "all" ? (d.milestone ? { on: d.on, milestone: place.milestones?.find((m) => m.id === d.milestone) } : { on: d.on, label: d.label }) : startsWithTask(d.on) ? { ...on, ...(d.label ? { label: d.label } : {}) } : aboutTeam(d.on) ? on : { ...on, ...(d.app ? { app: place.apps?.find((a) => a.id === d.app) ?? {} } : {}) };
  const does = d.steps.map((s) => {
    if (s.do === "task") return { do: s.do, title: s.title, to: (s.for === "none" || s.for === "who" ? s.for : who(s.for)) as For | undefined, ...(s.days ? { days: Number(s.days) } : {}) };
    if (s.do === "say") return { do: s.do, text: s.text, ...(s.to ? { to: who(s.to) ?? {} } : {}) };
    if (s.do === "ask") return { do: s.do, text: s.text, answers: s.answers, days: Number(askDays(s.days)) };
    if (s.do === "give" || s.do === "hand") return { do: s.do, to: who(s.to) };
    if (s.do === "note") return { do: s.do, title: s.title };
    if (s.do === "event") return { do: s.do, title: s.title, days: Number(eventDay(s.days)), at: Number(s.at) };
    if (s.do === "label") return { do: s.do, label: s.label };
    if (s.do === "due") return { do: s.do, days: Number(s.days || "1") };
    // A rule about a record changes that one.
    if (s.do === "record" || s.do === "set") return stepOf({ ...s, do: s.do, table: s.do === "set" && d.on === "record" ? d.records : s.table }, place.made, place.people, d.on === "record" ? tableAt(place.made, d.records) : undefined);
    if (s.do === "other") return otherOf(s, d.records, place.made, place.people);
    return s.do === "move" ? { do: s.do, column: col(s.column) } : { do: s.do };
  });
  return cleanRule({ when, does });
}
/** Two rules that say the same do the same. */
export const sameDraft = (a: Draft, b: Draft): boolean => { const bare = (d: Draft) => JSON.stringify({ ...d, steps: d.steps.map((s) => ({ ...s, key: 0 })) }); return bare(a) === bare(b); };
export const typedTitle = (v: string): string => [...v].slice(0, TITLE_MAX).join("");
export const typedText = (v: string): string => [...v].slice(0, SAY_MAX).join("");
export const typedQuestion = (v: string): string => [...v].slice(0, QUESTION_MAX).join("");
export const typedLabel = (v: string): string => [...v].slice(0, LABEL_MAX).join("");
export const typedSays = (v: string): string => [...v].slice(0, SAYS_MAX).join("");
export const maySay = (d: Draft): boolean => d.steps.length < STEPS_MAX;

// ---------------------------------------------------------------- a day that comes

/** The day that stands chosen, as its list has it. One of every other week is told by the next one there is. */
const dayOf = (d: Draft, today: string): string => (d.each !== "two" ? d.day[d.each] : dayAfter({ each: "two", from: d.day.two || dayAfter({ each: "week", day: 1 }, today) }, today));
export const eachOf = (d: Draft, today = todayKey()): Each | null => parseEach(d.each === "two" ? { each: "two", from: d.day.two || dayOf(d, today) } : { each: d.each, day: Number(d.day[d.each]) });
export const todayKey = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const EACH: { value: Each["each"]; label: string }[] = [{ value: "workday", label: "Every working day" }, { value: "week", label: "Every week" }, { value: "two", label: "Every other week" }, { value: "month", label: "Every month" }];
/** Which day of the week, of the two weeks to come, or of the month; none to choose for every working day. */
export function eachDays(d: Draft, today = todayKey()): { now: string; options: { value: string; label: string }[] } {
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  // The week begins on Monday here, as at work.
  const week = () => upTo(7).map((i) => ({ value: String(i % 7), label: `On ${weekday(i % 7)}` }));
  const two = () => upTo(14).map((i) => dayPlus(today, i)).map((day) => ({ value: day, label: `On ${weekday(dayOfWeek(day))}, from ${dayShort(day)}` }));
  const month = () => [...upTo(MONTH_END - 1).map((n) => ({ value: String(n), label: `On the ${nth(n)}` })), { value: String(MONTH_END), label: "On the last day" }];
  return { now: dayOf(d, today), options: d.each === "week" ? week() : d.each === "two" ? two() : d.each === "month" ? month() : [] };
}
/** When a rule that starts by itself runs first, from today on. */
export const firstDay = (e: Each, today = todayKey()): string => dayLong(dayAfter(e, today));

/** The labels a board's tasks have, the most used first. */
export function labelsOf(raw: unknown): string[] {
  const n = new Map<string, { label: string; n: number }>();
  for (const t of isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks : []) for (const l of isObj(t) && Array.isArray(t.labels) ? t.labels : []) {
    const label = ruleLine(l, LABEL_MAX), key = label.toLowerCase(), had = n.get(key);
    if (had) had.n++; else if (label) n.set(key, { label, n: 1 });
  }
  return [...n.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map((l) => l.label);
}
/** Which tasks a rule is for. A label no task has now is still offered when the rule asks for it. */
export const labelChoices = (labels: readonly string[], now: string): { value: string; label: string }[] =>
  [{ value: "", label: "With any label or none" }, ...(now && !hasLabel(labels, now) ? [now] : []).concat(labels).map((l) => ({ value: hasLabel([l], now) ? now : l, label: `Labelled ${l}` }))];

/** The sets of tasks a rule can wait for: a milestone's, or the ones with a label. */
export const setChoices = (place: Place, labels: readonly string[], label: string): { value: string; label: string }[] =>
  [...(place.milestones ?? []).map((m) => ({ value: `m ${m.id}`, label: `In the milestone ${listed(place, m)}` })), ...labelChoices(labels, label).filter((l) => l.value).map((l) => ({ ...l, value: `l ${l.value}` }))];
export const setOf = (d: Draft): string => (d.milestone ? `m ${d.milestone}` : d.label ? `l ${d.label}` : "");
export const withSet = (d: Draft, v: string): Draft => ({ ...d, milestone: v.startsWith("m ") ? v.slice(2) : "", label: v.startsWith("l ") ? v.slice(2) : "" });
/** The milestones as the Portal lists them. */
export const milestonesOf = (raw: unknown): Milestone[] => (isObj(raw) && Array.isArray(raw.milestones) ? raw.milestones : []).filter(isObj)
  .sort((a, b) => Number(a.status !== "open") - Number(b.status !== "open")).flatMap((m) => { const name = ruleLine(m.title, 80); return typeof m.id === "string" && m.id && name ? [{ id: m.id, name }] : []; });

/** The tables of a place, as the room that lists them has them (apps/tables/src/teamTables.ts). A teammate's Mini wrote it, so each is checked. */
export const tablesOf = (entries: readonly CoreEntry[]): Table[] => entries.flatMap((e): Table[] => {
  const id = /^t:([0-9a-z]{4,20})$/.exec(e.id)?.[1], v = isObj(e.value) ? e.value : {}, name = ruleLine(v.name, 80);
  const columns = (Array.isArray(v.columns) ? v.columns : []).flatMap((c, i): Column[] => (isObj(c) && typeof c.id === "string" && /^c\d{1,3}$/.test(c.id) ? [{ id: c.id, name: ruleLine(c.name, 80) || `Column ${i + 1}` }] : []));
  return id && name && columns.length ? [{ id, name, columns }] : [];
}).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
/** A column that is gone, in the list of what is: another table may have one of the same id. */
const underKey = (table: string, column: string): string => `${table} ${column}`;
export const tableChoices = (place: Place): { value: string; label: string }[] => (place.tables ?? []).map((t) => ({ value: t.id, label: `In ${listed(place, t)}` }));
/** Any row, or what it has to say, and where. */
export const underChoices = (place: Place, table: string): { value: string; label: string }[] =>
  [{ value: "", label: "Any new row" }, ...(place.tables?.find((t) => t.id === table)?.columns ?? []).map((c) => ({ value: c.id, label: `When it says something under ${c.name}${place.gone?.includes(underKey(table, c.id)) ? " (gone)" : ""}` }))];

/** Which app's items a rule is for. */
export const appChoices = (place: Place): { value: string; label: string }[] => [{ value: "", label: "In any app" }, ...(place.apps ?? []).map((a) => ({ value: a.id, label: `In ${a.name}` }))];

/** When a new task is due. A number a teammate's rule has and this list does not is offered too. */
export function dayChoices(now: string): { value: string; label: string }[] {
  const all = [["", "No date"], ["0", "The same day"], ["1", "The next day"], ["2", "2 days later"], ["3", "3 days later"], ["7", "A week later"], ["14", "2 weeks later"], ["30", "30 days later"]].map(([value = "", label = ""]) => ({ value, label }));
  const n = Number(now);
  return now && !all.some((a) => a.value === now) && n <= DAYS_MAX ? [...all, { value: now, label: `${n} days later` }] : all;
}

const forDays = (v: string): string => (v === "1" ? "For a day" : v === "7" ? "For a week" : v === "14" ? "For 2 weeks" : `For ${v} days`);
/** How long a question for everybody takes answers. Until somebody says, as long as a poll that is asked on a Monday needs. */
export const askDays = (days: string): string => (Number(days) > 0 && Number(days) <= ASK_DAYS_MAX ? days : "2");
export function askChoices(now: string): { value: string; label: string }[] {
  const all = ["1", "2", "3", "5", "7", "14"], n = askDays(now);
  return (all.includes(n) ? all : [...all, n].sort((a, b) => Number(a) - Number(b))).map((v) => ({ value: v, label: forDays(v) }));
}
/** How long nothing happens to a task, or nobody takes it, before a rule sees to it. */
export function stillChoices(now: string): { value: string; label: string }[] {
  const all = ["1", "2", "3", "5", "7", "14"], n = Number(now) > 0 && Number(now) <= STILL_MAX ? now : "3";
  return (all.includes(n) ? all : [...all, n].sort((a, b) => Number(a) - Number(b))).map((v) => ({ value: v, label: forDays(v) }));
}
/** What is wrong with a question as it is typed; "" while something is only missing. */
export const askWrong = (s: StepDraft): string => { const r = readyQuestion(s.text, s.answers, false); return "why" in r ? r.why : ""; };

/** An event is on a day to come: by then its hour has not passed. */
export const eventDay = (days: string): string => (Number(days) > 0 ? days : "1");
/** The hours of a day at work, by the half. One a teammate's rule has and this list does not is offered too. */
export function hourChoices(now: string): { value: string; label: string }[] {
  const all = Array.from({ length: 23 }, (_, i) => 7 * 60 + i * 30), n = Number(now);
  return [...(all.includes(n) ? all : [...all, n].sort((a, b) => a - b))].map((m) => ({ value: String(m), label: clock(m) }));
}

/** Rules many teams want, to start from: each opens in the form, with what only the team can say left to fill in. */
export function ideas(place: Place, rules: readonly RuleWords[] = []): { title: string; sub: string; draft: Draft }[] {
  const check = place.columns.find((c, i) => i > 0 && c.id !== place.done && /review|check|test|approv/i.test(c.name));
  const work = check ?? place.columns.find((c, i) => i > 0 && c.id !== place.done && /doing|progress/i.test(c.name));
  const first = (s: Partial<StepDraft>, d: Partial<Draft>): Draft => ({ ...newDraft(), ...d, steps: [{ ...newStep(s.do), ...s }] });
  // Of an app whose records get somewhere, the first by name.
  const goes = place.whole ? place.made?.find((t) => firstWhat(t).what) : undefined, far = firstWhat(goes);
  // Something is counted in one app, and there is a stock of it in another.
  const pair = place.whole ? stockIdea(place.made) : null, stock = place.whole ? stockTable(place.made) : null, low: Partial<Draft> = stock ? { on: "record", records: tableId(stock.t), what: `under ${stock.field.name}`, value: "5" } : {};
  const said = (d: Partial<Draft>) => whenWords(whenOf(place.made, { ...newDraft(), ...d }) as When);
  const all = [
    ...(pair ? [{ title: `Keep the numbers in ${pair.to.app} right`, sub: `When ${said({ on: "record", records: tableId(pair.from) })}, take what it says off the right ${pair.to.one}`, draft: first({ do: "other", ...pair.step }, { on: "record", records: tableId(pair.from) }) }] : []),
    ...(stock ? [{ title: "Order more in time", sub: `When ${said(low)}, add a task for somebody`, draft: first({ do: "task", title: "Order more", days: "1" }, low) }] : []),
    ...(goes ? [{ title: `Carry on from ${goes.app}`, sub: `When ${whenWords(whenOf([goes], { records: tableId(goes), ...far }) as When)}, add a task for somebody`, draft: first({ do: "task", title: "Follow up", days: "1" }, { on: "record", records: tableId(goes), ...far }) }] : []),
    check
      ? { title: `Tell somebody when a task needs a look`, sub: `When a task is moved to ${check.name}, tell a teammate`, draft: first({ do: "say", to: CHOOSE, text: "This is ready for you to look at" }, { on: "moved", column: check.id }) }
      : { title: "Have finished work checked", sub: "When a task is finished, add a task for whoever checks it", draft: first({ do: "task", title: "Check it", days: "1" }, { on: "done" }) },
    { title: "Begin the week with a plan", sub: "Every Monday, add a task to prepare it", draft: first({ do: "task", title: "Plan the week", days: "0" }, { on: "time" }) },
    ...(place.columns[0] && place.columns[0].id !== place.done ? [{ title: "Find somebody for what waits", sub: `When nobody takes a task in ${place.columns[0].name} for 3 days, ask who can`, draft: first({ do: "say", text: "Who can take this?" }, { on: "free", column: place.columns[0].id }) }] : []),
    ...(work ? [{ title: "Help with what is stuck", sub: `When nothing happens to a task in ${work.name} for 3 days, ask what is in the way`, draft: first({ do: "say", text: "Is anything in the way here?" }, { on: "still", column: work.id }) }] : []),
    { title: "Keep what is finished at hand", sub: "When a task is finished, put it on the team shelf", draft: first({ do: "shelf" }, { on: "done" }) },
    { title: "Hear how the week went", sub: "Every Friday, ask everybody one question", draft: first({ do: "ask", text: "How did this week go?", answers: ["Well", "So so", "It was hard"] }, { on: "time", day: { ...DAYS, week: "5" } }) },
    { title: "Never miss a new task", sub: "When a task is added, tell whoever sorts them", draft: first({ do: "say", to: CHOOSE, text: "Who takes this one?" }, { on: "added" }) },
    { title: "Help somebody new to start", sub: "When somebody joins, add a first task for them", draft: first({ do: "task", title: "Read how we work", for: "who" }, { on: "joined" }) },
    { title: "Carry out what is decided", sub: "When something is decided in a discussion, add a task for it", draft: first({ do: "task", title: "Carry out", for: "who" }, { on: "decided" }) },
    { title: "Do what a poll says", sub: "When a poll closes, add a task for whoever asked", draft: first({ do: "task", title: "Carry out", for: "who" }, { on: "closed" }) },
    ...(place.tables?.[0] ? [{ title: "Act on what comes in", sub: `When a row is added to ${place.tables[0].name}, add a task for it`, draft: first({ do: "task", title: "See to it" }, { on: "row", table: place.tables[0].id }) }] : []),
    { title: "Learn from a goal", sub: "When a goal is reached, start a look back with everybody", draft: first({ do: "look" }, { on: "reached" }) },
    { title: "Get ready in time", sub: "When a task is due soon, tell whoever waits for it", draft: first({ do: "say", to: CHOOSE, text: "This is due soon. Is anything in the way?" }, { on: "soon" }) },
    { title: "Notice what is late", sub: "When a task is late, tell whoever looks after the plan", draft: first({ do: "say", to: CHOOSE, text: "This is late. What does it need?" }, { on: "late" }) },
    ...(place.milestones?.length ? [{ title: "Learn from a milestone", sub: "When all of its tasks are finished, start a look back with everybody", draft: first({ do: "look" }, { on: "all", milestone: place.milestones[0]?.id ?? "" }) }] : []),
  ];
  // One the team has a rule like already is no idea any more.
  return all.filter(({ draft: d }) => !rules.some((r) => r.when.on === d.on && r.does[0]?.do === d.steps[0]?.do && (r.when.on !== "record" || waitsForLine(whenDraft(r.when).what) === waitsForLine(d.what))));
}
