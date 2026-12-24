// A rule while it is being written (frame/RulesDialog.tsx): what the fields hold, and the rule they make. Pure.
import { ID, actor } from "@mini/types/discussionIndex";
import { DAYS_MAX, SAY_MAX, STEPS_MAX, TITLE_MAX, cleanRule, ruleLine, type Actor, type Column, type For, type RuleWords, type Step, type When } from "@mini/types/teamRules";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** What a rule can name: the board's columns, the one finished tasks are in, and the people a task can be given to. */
export interface Place { columns: Column[]; done: string | null; people: Actor[] }
/** The board as the Portal answers it to whoever is looking. */
export function placeOf(raw: unknown): Place {
  const r = isObj(raw) ? raw : {}, b = isObj(r.board) ? r.board : {}, flow = isObj(b.reviewWorkflow) ? b.reviewWorkflow : {};
  const columns = (Array.isArray(b.columns) ? b.columns : []).flatMap((c): Column[] => (isObj(c) && typeof c.id === "string" && c.id ? [{ id: c.id, name: ruleLine(c.name, 80) || "A column" }] : []));
  const people = (Array.isArray(r.people) ? r.people : []).flatMap((p) => (isObj(p) && typeof p.id === "string" && ID.test(p.id) ? actor(p.id, p.name || p.email) ?? [] : []));
  return { columns, done: typeof flow.doneColumn === "string" ? flow.doneColumn : columns.at(-1)?.id ?? null, people };
}

export type On = When["on"];
export type Do = Step["do"];
/** `key` is for the list on the screen: two steps may say the same. The fields of another kind of step stay as they were, so changing the kind back loses nothing. */
export interface StepDraft { key: number; do: Do; title: string; text: string; /** "none", "who" or a person's id. */ for: string; /** A person's id, or "" for nobody. */ to: string; days: string; column: string }
export interface Draft { on: On; /** The column a task is moved to. */ column: string; /** Whom it is given to: "" is anybody. */ who: string; steps: StepDraft[] }

let next = 0;
export const newStep = (kind: Do = "task"): StepDraft => ({ key: ++next, do: kind, title: "", text: "", for: "none", to: "", days: "", column: "" });
export const newDraft = (): Draft => ({ on: "done", column: "", who: "", steps: [newStep()] });

export function draftOf(r: RuleWords): Draft {
  return {
    on: r.when.on, column: r.when.on === "moved" ? r.when.column.id : "", who: r.when.on === "given" ? r.when.to?.id ?? "" : "",
    steps: r.does.map((s): StepDraft => {
      const d = newStep(s.do);
      if (s.do === "task") return { ...d, title: s.title, for: typeof s.to === "string" ? s.to : s.to.id, days: s.days === undefined ? "" : String(s.days) };
      if (s.do === "say") return { ...d, text: s.text, to: s.to?.id ?? "" };
      if (s.do === "give") return { ...d, to: s.to.id };
      return s.do === "move" ? { ...d, column: s.column.id } : d;
    }),
  };
}
/** Every column and person of the place, and those `was` names that are gone, so a rule can be opened and kept as it was. */
export function choices(place: Place, was: RuleWords | null): Place {
  const columns = [...place.columns], people = [...place.people];
  const col = (c?: Column) => { if (c && !columns.some((x) => x.id === c.id)) columns.push({ id: c.id, name: `${c.name} (gone)` }); };
  const who = (a?: Actor) => { if (a && !people.some((x) => x.id === a.id)) people.push({ id: a.id, name: `${a.name} (gone)` }); };
  if (was?.when.on === "moved") col(was.when.column);
  if (was?.when.on === "given") who(was.when.to);
  for (const s of was?.does ?? []) { if (s.do === "move") col(s.column); else if (s.do === "give" || s.do === "say") who(s.to); else if (s.do === "task" && typeof s.to === "object") who(s.to); }
  return { ...place, columns, people };
}
/** What the fields make, or null while something is missing. */
export function ruleOf(d: Draft, place: Place): RuleWords | null {
  const col = (id: string) => place.columns.find((c) => c.id === id), who = (id: string) => place.people.find((p) => p.id === id);
  const when = d.on === "moved" ? { on: d.on, column: col(d.column) } : d.on === "given" ? { on: d.on, ...(d.who ? { to: who(d.who) ?? {} } : {}) } : { on: d.on };
  const does = d.steps.map((s) => {
    if (s.do === "task") return { do: s.do, title: s.title, to: (s.for === "none" || s.for === "who" ? s.for : who(s.for)) as For | undefined, ...(s.days ? { days: Number(s.days) } : {}) };
    if (s.do === "say") return { do: s.do, text: s.text, ...(s.to ? { to: who(s.to) ?? {} } : {}) };
    if (s.do === "give") return { do: s.do, to: who(s.to) };
    return s.do === "move" ? { do: s.do, column: col(s.column) } : { do: s.do };
  });
  return cleanRule({ when, does });
}
/** Two rules that say the same do the same. */
export const sameDraft = (a: Draft, b: Draft): boolean => { const bare = (d: Draft) => JSON.stringify({ ...d, steps: d.steps.map((s) => ({ ...s, key: 0 })) }); return bare(a) === bare(b); };
export const typedTitle = (v: string): string => [...v].slice(0, TITLE_MAX).join("");
export const typedText = (v: string): string => [...v].slice(0, SAY_MAX).join("");
export const maySay = (d: Draft): boolean => d.steps.length < STEPS_MAX;

/** When a new task is due. A number a teammate's rule has and this list does not is offered too. */
export function dayChoices(now: string): { value: string; label: string }[] {
  const all = [["", "No date"], ["0", "The same day"], ["1", "The next day"], ["2", "2 days later"], ["3", "3 days later"], ["7", "A week later"], ["14", "2 weeks later"], ["30", "30 days later"]].map(([value = "", label = ""]) => ({ value, label }));
  const n = Number(now);
  return now && !all.some((a) => a.value === now) && n <= DAYS_MAX ? [...all, { value: now, label: `${n} days later` }] : all;
}

/** Rules many teams want, to start from: each opens in the form, with what only the team can say left to fill in. */
export function ideas(place: Place): { title: string; sub: string; draft: Draft }[] {
  const check = place.columns.find((c, i) => i > 0 && c.id !== place.done && /review|check|test|approv/i.test(c.name));
  const first = (s: Partial<StepDraft>, d: Partial<Draft>): Draft => ({ ...newDraft(), ...d, steps: [{ ...newStep(s.do), ...s }] });
  return [
    { title: "Keep what is finished at hand", sub: "When a task is finished, put it on the team shelf", draft: first({ do: "shelf" }, { on: "done" }) },
    check
      ? { title: `Tell somebody when a task needs a look`, sub: `When a task is moved to ${check.name}, tell a teammate`, draft: first({ do: "say", text: "This is ready for you to look at" }, { on: "moved", column: check.id }) }
      : { title: "Have finished work checked", sub: "When a task is finished, add a task for whoever checks it", draft: first({ do: "task", title: "Check it", days: "1" }, { on: "done" }) },
    { title: "Never miss a new task", sub: "When a task is added, tell whoever sorts them", draft: first({ do: "say", text: "Who takes this one?" }, { on: "added" }) },
  ];
}
