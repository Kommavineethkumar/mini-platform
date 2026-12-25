// What bringing these highlights in would do, in words, and doing it. The preview and the import both come from `planOf`, so what
// the person was shown is what is added.
import type { Found } from "@mini/bring/found";
import { leftParts } from "@mini/bring/found";
import type { api } from "../api";
import { TOOLS, type Tool } from "../bring/model";
import type { Added } from "../bring/desk";
import { highlightsWord, REASONS, workKey, type Left, type Work } from "./model";
import type { Shelf } from "./read";
import { CHECK_UNITS, worksInCalls, type WorkAdd, type WorkCheckOutput } from "./serve";
import { leadOf, UNIT_MAX, unitLength, unitOf } from "./write";
import { bookName } from "../sources/books";

type Api = Pick<typeof api, "highlightsCheck" | "highlightsAdd">;
const SAMPLE = 5;

/** The books and pages as they would be written, and what is too long for a note. */
export function prepare(shelf: Pick<Shelf, "works" | "tool">): { works: { add: WorkAdd; work: Work }[]; left: Left[] } {
  const left: Left[] = [];
  const works = shelf.works.flatMap((work) => {
    const units = work.marks.flatMap((m) => { const u = unitOf(work, m, shelf.tool); if (unitLength(u) <= UNIT_MAX) return [u]; left.push({ text: m.text || m.note || "", reason: "long" }); return []; });
    const times = work.marks.flatMap((m) => m.at ?? []).sort((a, b) => a - b), [first] = times, last = times.at(-1);
    return units.length ? [{ work, add: { key: workKey(work), lead: leadOf(work), units, ...(first === undefined ? {} : { createdAt: first }), ...(last === undefined ? {} : { updatedAt: last }) } }] : [];
  });
  return { works, left };
}

/** Which of them are here, asked in as many calls as it takes. */
export async function askWorks(works: readonly WorkAdd[], a: Pick<Api, "highlightsCheck">, expectedWorkspace?: string): Promise<WorkCheckOutput["works"]> {
  const out: WorkCheckOutput["works"] = [];
  let ask: { key: string; marks: string[] }[] = [], n = 0;
  const send = async (): Promise<void> => { if (ask.length) out.push(...(await a.highlightsCheck({ works: ask, ...(expectedWorkspace === undefined ? {} : { expectedWorkspace }) })).works); ask = []; n = 0; };
  for (const w of works) {
    if (n + w.units.length + 1 > CHECK_UNITS) await send();
    ask.push({ key: w.key, marks: w.units.map((u) => u.mark) });
    n += w.units.length + 1;
  }
  await send();
  return out;
}

export interface Plan extends Found { works: WorkAdd[]; tool: Tool; notes: string[] }
const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

export function planOf(shelf: Shelf, known: WorkCheckOutput["works"]): Plan {
  const { works, left } = prepare(shelf), had = new Map(known.map((k) => [k.key, new Set(k.here)]));
  const fresh = works.flatMap(({ add, work }) => { const units = add.units.filter((u) => !had.get(add.key)?.has(u.mark)); return units.length ? [{ add: { ...add, units }, work, grows: had.has(add.key) }] : []; });
  const adds = fresh.reduce((n, w) => n + w.add.units.length, 0), here = works.reduce((n, w) => n + w.add.units.length, 0) - adds, grows = fresh.filter((w) => w.grows).length, makes = fresh.length - grows;
  const pages = fresh.every((w) => w.work.url), what = pages ? "page" : fresh.some((w) => w.work.url) ? "book or page" : "book", whats = what === "book or page" ? "books and pages" : `${what}s`;
  return {
    adds, works: fresh.map((w) => w.add), tool: shelf.tool,
    message: adds ? `${highlightsWord(adds)} from ${count(fresh.length, what, whats)} to add.` : here ? "Nothing to add. These highlights are already here." : "There are no highlights to add in this file.",
    sample: fresh.slice(0, SAMPLE).map((w) => [w.work.url ? w.work.title : bookName(w.work), w.add.units.length.toLocaleString("en")]),
    notes: [
      ...(fresh.length > SAMPLE ? [`And ${(fresh.length - SAMPLE).toLocaleString("en")} more.`] : []),
      ...(makes && !grows ? [makes === 1 ? "It gets a note of its own, with where each highlight is from." : `Each ${what} gets a note, with where each highlight is from.`] : []),
      ...(grows ? [`${count(grows, "note")} you have ${grows === 1 ? "gets" : "get"} the new highlights at the end.${makes ? ` ${count(makes, "new note")} for the others.` : ""}`] : []),
      ...(here && adds ? [`${highlightsWord(here)} ${here === 1 ? "is" : "are"} already here, so ${here === 1 ? "it is" : "they are"} not added again.`] : []),
      ...(shelf.again ? [`${shelf.again === 1 ? "1 is an earlier version or a repeat" : `${shelf.again.toLocaleString("en")} are earlier versions or repeats`}. Only the last one is kept.`] : []),
    ],
    counted: "Line",
    ...leftParts([...shelf.left, ...left], REASONS, ["entry", "entries"]),
  };
}

/** "41 highlights added from Kindle". */
export const highlightsAdded = (n: number, from: Tool): string => `${highlightsWord(n)} added from ${TOOLS[from]}`;

/** Adds a plan's highlights, a piece at a time under one import. Rejects only when nothing was added at all. */
export async function addPlan(plan: Pick<Plan, "works" | "tool">, a: Pick<Api, "highlightsAdd">, expectedWorkspace?: string): Promise<Added> {
  const out: Added = { import: "", added: 0, here: 0, from: plan.tool };
  try {
    for (const works of worksInCalls(plan.works)) {
      const r = await a.highlightsAdd({ works, from: plan.tool, ...(out.import ? { import: out.import } : {}), ...(expectedWorkspace === undefined ? {} : { expectedWorkspace }) });
      if (r.added) out.import = r.import;
      out.added += r.added;
      out.here += r.here;
    }
  } catch (e) {
    if (!out.added) throw e;
    out.error = e;
  }
  return { ...out, said: out.added ? highlightsAdded(out.added, plan.tool) : "These highlights were already here" };
}
