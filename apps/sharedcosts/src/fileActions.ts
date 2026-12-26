// The actions that bring in a file of shared costs. What a file means is in files.ts; the file's own text is read here again,
// whatever the window showed.
import { cutShort, type Found, leftParts, short } from "@mini/bring/found";
import type { WorkerCtx } from "@mini/sdk/worker";
import { dayInWords, dayOf } from "./days";
import { andWords, type Entry, type Group, GROUP_NAME_MAX, isPayment, NO_SUMS, type Person, worthOf } from "./group";
import { type CostsFile, CSV_CHARS_MAX, groupNameOf, guessMe, matchPeople, planCosts, readCostsFile, REASONS, tooLong } from "./files";
import { plainMoney } from "./money";
import { change, createWith, type Draft, getMany, listGroups, myName, open, refuse } from "./store";
import { takeAway, WORDS } from "./spending";
import type { Undo } from "./worker";
import { countWord, paidWords, titleOf } from "./words";

export interface LastImport { id: string; name: string; group: string; count: number; at: number }
interface FileInput {
  text: string; name?: string;
  /** Which of the file's people keeps this group, by place: the first is 0. */
  me?: number;
  /** A group's id, or "new". */
  target?: string;
}
export type FileActions = {
  "sharedcosts.import.preview.v1": { input: FileInput; output: Found & { people: string[]; me: number; targets: { value: string; label: string }[]; target: string } };
  "sharedcosts.import.v1": { input: FileInput; output: { id: string; added: number; alreadyHere: number; leftOut: number; group?: { id: string; name: string }; message: string; undo?: Undo } };
  "sharedcosts.import.undo.v1": { input: { id: string }; output: { removed: number; deletedGroup?: string; message: string } };
  "sharedcosts.import.last.v1": { input: Record<string, never>; output: { last: LastImport | null } };
};

const IMPORTS = "imports";
const IMPORTS_KEPT = 3;
/** Each entry's id holds its import and its place in it, so `marks[place]` tells how it was when it came in. */
interface Kept extends LastImport { groupId: string; made?: true; people: string[]; marks: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
function readKept(v: unknown): Kept[] {
  const files: unknown[] = isObj(v) && Array.isArray(v.files) ? v.files : [];
  return files.flatMap((f) => (isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.group === "string" && typeof f.groupId === "string" && typeof f.count === "number" && typeof f.at === "number"
    ? [{ id: f.id, name: f.name, group: f.group, groupId: f.groupId, count: f.count, at: f.at, ...(f.made === true ? { made: true as const } : {}), people: texts(f.people), marks: texts(f.marks) }] : []));
}
/** The same entry gives the same short mark (FNV-1a), whatever order its fields come back from storage in. That its share was
 *  written into Spending is no change to the entry. */
function markOf(e: Entry): string {
  const text = JSON.stringify(Object.entries(e).filter(([k]) => k !== "spent").sort(([a], [b]) => (a < b ? -1 : 1)));
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Takes the shares of these entries out of Spending, and says what became of them. */
async function sharesOut(ctx: WorkerCtx, entries: readonly Entry[]): Promise<string[]> {
  const said = new Map<string, number>();
  for (const e of entries) {
    const words = !isPayment(e) && e.spent ? (await takeAway(ctx, e.id)).said : undefined;
    if (words) said.set(words, (said.get(words) ?? 0) + 1);
  }
  return [...said].map(([words, n]) => (n === 1 ? words : words === WORDS.removed ? `${n} of your shares are taken out of Spending too.` : words === WORDS.left ? `${n} of your shares stay in Spending, because you changed them there.` : words));
}

const entriesWord = (all: readonly object[]): string => {
  const payments = all.filter((e) => "from" in e).length, costs = all.length - payments;
  return [costs ? countWord(costs, "cost") : "", payments ? countWord(payments, "payment") : ""].filter(Boolean).join(" and ") || "nothing";
};

export function fileActions(random: () => string) {
  function read(input: FileInput | undefined): CostsFile {
    if (typeof input?.text !== "string") throw refuse("text must be the content of a CSV file.");
    if (input.text.length > CSV_CHARS_MAX) throw refuse("This file is too large. A group's costs are far below 1 MB.");
    const file = readCostsFile(input.text);
    if (!file) throw refuse("This is not a file that Shared costs knows. It reads the CSV export of a group in Splitwise, and its own.");
    if (file.people.length < 2) throw refuse("There are not two people in this file.");
    if (!file.rows.length && file.unclosedAt) throw refuse(cutShort(file.unclosedAt));
    if (!file.rows.length) throw refuse("There are no costs in this file.");
    return file;
  }
  async function around(ctx: WorkerCtx, file: CostsFile, input: FileInput): Promise<{ me: number; targets: { value: string; label: string }[]; target: string; name: string }> {
    // An import and its way back are written in one step, which only a group of the person's own allows.
    const groups = (await listGroups(ctx)).filter((g) => !g.archived && !g.team && g.currency === file.currency), name = groupNameOf(typeof input.name === "string" ? input.name : "", GROUP_NAME_MAX);
    const me = Number.isInteger(input.me) && (input.me as number) >= 0 && (input.me as number) < file.people.length ? (input.me as number) : guessMe(file, await myName(ctx));
    // A group that already has everyone of the file is most likely the one it came from.
    const all = (g: Group): boolean => { const m = matchPeople(file, me, g.people, () => ""); return typeof m !== "string" && !m.fresh.length; };
    const target = input.target === "new" || groups.some((g) => g.id === input.target) ? (input.target as string) : (me >= 0 && groups.find(all)?.id) || "new";
    return { me, target, name, targets: [{ value: "new", label: "A new group" }, ...groups.map((g) => ({ value: g.id, label: g.name }))] };
  }
  const must = <T>(v: T | string): T => { if (typeof v === "string") throw refuse(v, "conflict"); return v; };
  const newPerson = (): string => `p_${random()}`;

  return {
    async "sharedcosts.import.preview.v1"(input: FileInput, ctx: WorkerCtx) {
      const file = read(input), { me, target, targets, name } = await around(ctx, file, input), say = (n: number): string => plainMoney(n, file.currency), today = dayOf(new Date());
      const base = { people: file.people, me, targets, target };
      if (me < 0) return { adds: 0, message: "Choose which one is you.", sample: [], notes: [], ...leftParts([], REASONS), ...base };
      const d = target === "new" ? null : await open(ctx, target), { people, ids, fresh } = must(matchPeople(file, me, d?.group.people ?? [], newPerson));
      const group = { people, currency: file.currency }, plan = planCosts(file, group, ids, d?.entries ?? []), entries = plan.entries.map((e) => ({ ...e.entry, id: "", at: 0 }) as Entry), n = entries.length;
      const total = entries.reduce((sum, e) => sum + (isPayment(e) ? 0 : worthOf(e, file.currency)), 0);
      const notes = [
        n && !d ? `The new group is called “${name}”. You can change that afterwards.` : "",
        n && d && fresh.length ? `New in “${d.group.name}”: ${andWords(fresh)}.` : "",
        plan.known ? (plan.known === 1 ? "1 is already here, so it is not added again." : `${plan.known} are already here, so they are not added again.`) : "",
        file.unclosedAt ? cutShort(file.unclosedAt) : "",
        plan.differs || file.unclosedAt ? "What is left out changes who owes whom, so the balances will not be the same as in the file." : n && !plan.known && !d ? "The balances come out the same as in the file, to the cent." : "",
        plan.totalsOff ? "The totals at the end of the file are not what its own rows add up to. The rows are what is used." : "",
        n && file.kind === "splitwise" ? "Splitwise's file does not name who paid. A cost counts as paid by the person who gets money back for it." : "",
        n && file.categories ? "Categories do not come along." : "",
        n && file.unclear ? `The day ${file.unclear.text} is read as ${dayInWords(file.unclear.date, today)}. If that is wrong, write the days in the file like 2026-12-24 first.` : "",
      ].filter(Boolean);
      return {
        adds: n, message: n ? `${entriesWord(entries)} to add${total ? `, ${say(total)} in all` : ""}.` : "Nothing to add.",
        sample: entries.slice(0, 5).map((e) => [titleOf(e, people), dayInWords(e.date, today), isPayment(e) ? "Payment" : paidWords(e.paid, people), isPayment(e) ? say(e.amount) : plainMoney(e.amount, e.other?.currency ?? file.currency)]),
        notes, ...leftParts(plan.left, REASONS), ...base,
      };
    },

    async "sharedcosts.import.v1"(input: FileInput, ctx: WorkerCtx) {
      const file = read(input), { me, target, name } = await around(ctx, file, input), from = short(typeof input.name === "string" ? input.name : "", 80) || "a file";
      if (me < 0) throw refuse("Say which of the people in the file is you.");
      const id = random(), at = Date.now(), before = (await getMany(ctx, [IMPORTS]))[IMPORTS];
      const fill = (d: Draft, people: Person[], ids: readonly string[], made: boolean): { added: Entry[]; known: number; left: number } => {
        const here = d.entries, plan = planCosts(file, { people, currency: d.group.currency }, ids, here), long = tooLong(plan.entries, d.group.months);
        if (long) throw refuse(long, "conflict");
        // Written one after the other, so the file's order is kept inside a day.
        const added = plan.entries.map((e, i) => ({ ...e.entry, id: `${d.group.id}.${id}-${i}`, at: at + i / 1000 }) as Entry);
        if (!added.length) return { added, known: plan.known, left: plan.left.length };
        const was = new Set(made ? [] : d.group.people.map((p) => p.id));
        d.group = { ...d.group, people };
        d.putAll(added);
        const kept: Kept = { id, name: from, group: d.group.name, groupId: d.group.id, count: added.length, at, ...(made ? { made: true } : {}), people: people.filter((p) => !was.has(p.id)).map((p) => p.id), marks: added.map(markOf) };
        d.beside.checks[IMPORTS] = before === undefined ? { present: false } : { present: true, value: before };
        d.beside.entries[IMPORTS] = { v: 1, files: [kept, ...readKept(before)].slice(0, IMPORTS_KEPT) };
        return { added, known: plan.known, left: plan.left.length };
      };
      const said = (r: ReturnType<typeof fill>, group: Pick<Group, "id" | "name">) => ({
        id: r.added.length ? id : "", added: r.added.length, alreadyHere: r.known, leftOut: r.left,
        message: r.added.length ? `Added ${entriesWord(r.added)} to ${target === "new" ? "a new group, " : ""}${group.name}.` : "Nothing was added.",
        ...(r.added.length ? { group: { id: group.id, name: group.name }, undo: { action: "sharedcosts.import.undo.v1", input: { id }, title: `Take back what came from ${from}`.slice(0, 80) } } : {}),
      });

      if (target !== "new") return change(ctx, target, (d) => { const { people, ids } = must(matchPeople(file, me, d.group.people, newPerson)), r = fill(d, people, ids, false); return () => said(r, d.group); });
      const { people, ids } = must(matchPeople(file, me, [], newPerson)), fresh: Group = { id: `g_${random()}`, name, currency: file.currency, people, months: [], changed: at, sums: NO_SUMS };
      if (!planCosts(file, fresh, ids, []).entries.length) return said({ added: [], known: 0, left: file.rows.length + file.left.length }, fresh);
      let r: ReturnType<typeof fill> = { added: [], known: 0, left: 0 };
      const group = await createWith(ctx, fresh, (d) => { r = fill(d, people, ids, true); });
      return said(r, group);
    },

    async "sharedcosts.import.undo.v1"(input: { id: string }, ctx: WorkerCtx) {
      const before = (await getMany(ctx, [IMPORTS]))[IMPORTS], file = readKept(before).find((f) => f.id === input?.id);
      if (!file) throw refuse("That import can no longer be taken back.", "not_found");
      const start = `${file.groupId}.${file.id}-`;
      const goneOf = (d: Draft): Entry[] => {
        // The others of the group count on these costs, and some may have settled them.
        if (d.group.team) throw refuse(`“${d.group.name}” is shared with ${d.group.team.place} now, so what came from ${file.name} stays. Delete what is not needed one by one.`, "conflict");
        return d.entries.filter((e) => e.id.startsWith(start) && file.marks[Number(e.id.slice(start.length))] === markOf(e));
      };
      // Their shares go out of Spending first: were this to stop halfway, the import is still here to be taken back again.
      const spending = await sharesOut(ctx, goneOf(await open(ctx, file.groupId)));
      const r = await change(ctx, file.groupId, (d) => {
        const all = d.entries, gone = goneOf(d), stayed = file.marks.length - gone.length;
        d.beside.checks[IMPORTS] = { present: true, value: before };
        d.beside.entries[IMPORTS] = { v: 1, files: readKept(before).filter((f) => f.id !== file.id) };
        const left = stayed ? ` ${stayed === 1 ? "1 you changed or deleted since was left as it is." : `${stayed} you changed or deleted since were left as they are.`}` : "";
        if (file.made && gone.length === all.length && !stayed && d.group.name === file.group && !d.group.trip && d.group.people.every((p) => p.me || file.people.includes(p.id))) {
          d.group = { ...d.group, deleted: Date.now() };
          return () => ({ removed: gone.length, deletedGroup: d.group.id, message: `Took back the group ${d.group.name} with ${entriesWord(gone)}.` });
        }
        d.takeAll(new Set(gone.map((e) => e.id)));
        const used = new Set([...d.entries, ...d.trash.map((t) => t.entry)].flatMap((e) => (isPayment(e) ? [e.from, e.to] : [...e.paid, ...e.of].map(([p]) => p))));
        const people = d.group.people.filter((p) => used.has(p.id) || !file.people.includes(p.id));
        if (people.length >= 2) d.group = { ...d.group, people };
        return () => ({ removed: gone.length, message: `Took back ${entriesWord(gone)} from ${d.group.name}.${left}` });
      });
      return { ...r, message: [r.message, ...spending].join(" ") };
    },

    async "sharedcosts.import.last.v1"(_input: Record<string, never>, ctx: WorkerCtx) {
      const [f] = readKept((await getMany(ctx, [IMPORTS]))[IMPORTS]);
      return { last: f ? { id: f.id, name: f.name, group: f.group, count: f.count, at: f.at } : null };
    },
  };
}
