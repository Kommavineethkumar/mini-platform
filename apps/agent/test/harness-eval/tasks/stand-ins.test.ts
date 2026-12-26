/**
 * The apps that `World` plays by hand (world.ts) must answer as the real ones do, or a task passes on an answer Mini never gives.
 * The same calls go to both: what one refuses the other refuses with the same code, and every field a stand-in answers is
 * there in the real answer with the same type; sums, counts, dates and names are the same too. A stand-in may say less than the app.
 *
 * Not compared: the Browser, which needs one, and what a meeting with others adds, which needs a shared schedule.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WholeMini } from "./whole";
import { World } from "./world";

type Obj = Record<string, unknown>;
const FILES = { "Downloads/invoice.txt": "Invoice\nTotal 1200", "Downloads/b.txt": "b" };
/** What both have before the first call, and `NOTE`, `TASK` and `EVENT` stand for the ids each gave them. */
const hand = () => new World({
  notes: [{ id: "n_1", text: "Passport\nExpires 2029" }], files: { ...FILES }, spending: [{ id: "s_1", date: "2026-03-05", amount: 90, what: "Vegetables", category: "Food" }],
  bills: [{ id: "b_1", name: "Electricity", amount: 1850, date: "2026-03-14", paid: false }],
  board: [{ id: "t_1", title: "Fix the tap", column: "To do", due: "2026-03-13", assignee: null }], events: [{ id: "e_1", title: "Plan the week", start: "2026-03-13T10:00", end: "2026-03-13T11:00", people: [] }],
  people: [
    { id: "k_ravi", name: "Ravi Menon", date: "2026-03-20", gifts: ["A kite"], promises: [{ id: "p_photos", text: "Send the photos", by: "2026-03-15" }] },
    { id: "k_asha1", name: "Asha Rao" }, { id: "k_asha2", name: "Asha Bose" },
  ],
} as ConstructorParameters<typeof World>[0]);
const real = () => new WholeMini({
  home: { files: { ...FILES }, board: [{ id: "t_1", title: "Fix the tap", column: "To do", due: "2026-03-13", assignee: null }] },
  // The person lets Chat read their own events, as every task with a calendar supposes. Without it Schedule says "A private event".
  settings: { schedule: { chatReadsPrivate: true } },
  did: [
    ["schedule.event.create.v1", { title: "Plan the week", date: "2026-03-13", time: "10:00", minutes: 60 }],
    ["notes.create.v1", { text: "Passport\nExpires 2029" }], ["spending.currency.set.v1", { currency: "INR" }], ["bills.currency.set.v1", { currency: "INR" }],
    ["spending.limit.set.v1", { limit: 60000 }], ["spending.add.v1", { amount: 90, what: "Vegetables", category: "Food", date: "2026-03-05" }], ["bills.add.v1", { name: "Electricity", amount: 1850, howOften: "1 month", next: "2026-03-14", payMyself: true }],
    ["keepintouch.person.add.v1", { name: "Ravi Menon", birthday: "03-20" }], ["keepintouch.gift.add.v1", { name: "Ravi", idea: "A kite" }], ["keepintouch.promise.add.v1", { name: "Ravi", text: "Send the photos", by: "2026-03-15" }],
    ["keepintouch.person.add.v1", { name: "Asha Rao" }], ["keepintouch.person.add.v1", { name: "Asha Bose" }],
    ...["Ravi Menon", "Asha Rao", "Asha Bose"].map((name): [string, Obj] => ["people.add.v1", { name }]),
  ],
});

const CALLS: [action: string, input: Obj][] = [
  ["notes.search.v1", { query: "passport" }], ["notes.list.v1", {}], ["notes.get.v1", { id: "NOTE" }], ["notes.get.v1", { id: "n_none" }],
  ["notes.append.v1", { title: "Passport", text: "In the drawer" }], ["notes.append.v1", { id: "NOTE", text: "- a copy" }], ["notes.append.v1", { id: "n_none", text: "x" }], ["notes.append.v1", { title: "Shopping", text: "milk" }], ["notes.create.v1", { text: "New\nnote" }],
  ["notes.update.v1", { id: "NOTE", text: "Passport\nchanged" }], ["notes.update.v1", { id: "n_none", text: "x" }], ["notes.delete.v1", { id: "NOTE" }],
  ["files.list.v1", {}], ["files.list.v1", { path: "Downloads" }], ["files.list.v1", { path: "Nowhere" }], ["files.search.v1", { query: "Total" }], ["files.read.v1", { path: "Downloads/invoice.txt" }], ["files.read.v1", { path: "none.txt" }],
  ["files.folder.read.v1", { path: "Downloads" }], ["files.folder.read.v1", { path: "Nowhere" }],
  ["files.write.v1", { path: "a.txt", content: "x" }], ["files.folder.create.v1", { path: "Invoices" }], ["files.folder.create.v1", { path: "Invoices" }], ["files.move.v1", { path: "Downloads/invoice.txt", to: "Invoices" }], ["files.move.v1", { path: "none.txt", to: "Invoices" }],
  ["files.move.v1", { path: "Downloads/b.txt", to: "Nowhere" }], ["files.trash.v1", { path: "a.txt" }], ["files.trash.v1", { path: "none.txt" }],
  ["editor.read.v1", { path: "Downloads/b.txt" }], ["editor.read.v1", { path: "none.txt" }], ["editor.write.v1", { path: "c.txt", content: "x" }],
  ["schedule.event.create.v1", { title: "Dentist", date: "2026-03-13", time: "15:00", minutes: 60 }], ["schedule.events.list.v1", { from: "2026-03-12", to: "2026-03-14" }],
  ["schedule.event.create.v1", { title: "Dentist", date: "tomorrow", time: "3 PM" }], ["schedule.event.create.v1", { title: "Call", date: "2026-03-12", time: "08:00" }],
  ["schedule.meeting.brief.v1", { id: "EVENT" }], ["schedule.meeting.brief.v1", { id: "e_none" }],
  ["spending.add.v1", { amount: 450, what: "Lunch", category: "Food" }], ["spending.add.v1", { text: "120 tea", category: "Food", date: "2026-03-11" }], ["spending.add.v1", { what: "Lunch" }], ["spending.search.v1", { query: "lunch" }], ["spending.month.v1", {}], ["spending.overview.v1", {}], ["spending.update.v1", { id: "e_none", amount: 5 }],
  ["teamboard.tasks.list.v1", {}], ["teamboard.tasks.list.v1", { query: "tap" }], ["teamboard.tasks.list.v1", { column: "Done" }], ["teamboard.task.get.v1", { id: "TASK" }], ["teamboard.task.get.v1", { id: "t_none" }], ["teamboard.task.create.v1", { title: "Buy a washer", column: "To do" }],
  ["teamboard.task.update.v1", { id: "TASK", column: "Done" }], ["teamboard.task.update.v1", { id: "t_none", column: "Done" }], ["teamboard.tasks.list.v1", {}],
  ["bills.list.v1", {}], ["bills.upcoming.v1", { days: 7 }], ["bills.paid.v1", { name: "Electricity" }], ["bills.paid.v1", { name: "Nothing" }], ["bills.upcoming.v1", { days: 7 }],
  ["spending.setup.v1", {}], ["belongings.search.v1", {}], ["keepintouch.coming.v1", { days: 30 }], ["keepintouch.promise.add.v1", { name: "Ravi", text: "Bring the tent", by: "2026-03-20" }], ["keepintouch.promise.add.v1", { name: "Asha", text: "x" }], ["keepintouch.promise.add.v1", { name: "Nobody", text: "x" }],
  ["people.lookup.v1", { name: "Ravi", fields: ["keepintouch"], unattended: false }], ["people.lookup.v1", { name: "Asha", fields: [], unattended: false }], ["people.lookup.v1", { name: "Nobody", unattended: false }], ["people.lookup.v1", { name: "Ravi" }],
  ["platform.reminder.set.v1", { text: "Pay", at: "2026-03-13T09:00Z", tzOffsetMinutes: 0 }], ["platform.reminder.set.v1", { text: "Pay" }],
  ...["platform.reminder.list.v1", "sharedcosts.groups.list.v1", "trips.list.v1", "chores.list.v1", "habits.list.v1"].map((a): [string, Obj] => [a, {}]),
];

type Answer = { ok: Obj } | { refused: string };
const ask = async (w: World, action: string, input: Obj): Promise<Answer> => {
  try {
    let r = (await w.invoke(action, input, "run")) as { status: string; output?: Obj; request?: string };
    // What leaves for others is asked about first, by both. The person says yes.
    if (r.status === "pending" && r.request && action.startsWith("teamboard.")) { await w.waitRequest(r.request); r = (await w.invoke(action, input, "run")) as typeof r; }
    return r.status === "ok" ? { ok: r.output ?? {} } : { refused: r.status };
  } catch (e) { return { refused: (e as { code?: string }).code ?? String(e) }; }
};
const kind = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "list" : typeof v);
/** Values that must be the same too. Ids, dates of saving and wording may differ. */
const SAME = /(?:^|\.)(?:created|total|count|left|limit|spent|inSpending|amount|date|start|end|title|name)$/;
/** People, files and notes in the order of their names, as an app may list them by an id of its own. */
const byName = (list: unknown[]) => [...list].sort((a, b) => String((a as Obj)?.name ?? "").localeCompare(String((b as Obj)?.name ?? "")));
/** What the stand-in says that the app does not, as paths. */
function extra(by: unknown, app: unknown, at = ""): string[] {
  if (kind(by) !== kind(app)) return [`${at || "answer"}: ${kind(by)}, and the app says ${app === undefined ? "nothing" : kind(app)}`];
  if (Array.isArray(by) && Array.isArray(app)) return by.length !== app.length ? [`${at}: ${by.length} in the list, and the app has ${app.length}`] : by.length ? extra(byName(by)[0], byName(app)[0], `${at}[]`) : [];
  if (SAME.test(at) && by !== app) return [`${at}: ${by}, and the app says ${app}`];
  return kind(by) === "object" ? Object.entries(by as Obj).flatMap(([k, v]) => extra(v, (app as Obj)[k], at ? `${at}.${k}` : k)) : [];
}

describe("the apps played by hand answer as the real ones", () => {
  const answers: { call: string; by: Answer; app: Answer }[] = [];
  let back = () => {};
  beforeAll(async () => {
    const a = hand(), b = real();
    back = await b.open();
    const id = (await b.see("notes.list.v1")).notes[0].id as string, task = (await b.see("teamboard.tasks.list.v1")).tasks[0].id as string, event = (await b.see("schedule.events.list.v1")).events[0].id as string;
    for (const [action, input] of CALLS) {
      const as = (of: Record<string, string>) => (of[String(input.id)] ? { ...input, id: of[String(input.id)] } : input);
      answers.push({ call: `${action} ${JSON.stringify(input)}`, by: await ask(a, action, as({ NOTE: "n_1", TASK: "t_1", EVENT: "e_1" })), app: await ask(b, action, as({ NOTE: id, TASK: task, EVENT: event })) });
    }
  }, 60_000);
  afterAll(() => back());

  it.each(CALLS.map(([action, input], i) => ({ call: `${action} ${JSON.stringify(input)}`, i })))("$call", ({ i }) => {
    const { by, app } = answers[i];
    if ("refused" in by || "refused" in app) expect(by).toEqual(app);
    else expect(extra(by.ok, app.ok)).toEqual([]);
  });
});
