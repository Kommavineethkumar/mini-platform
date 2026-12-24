// Look inside a zip (Labs): what it says. Pure.
import { formatBytes } from "../core";
import type { JobResult } from "../pick/job";
import type { Here } from "./here";
import type { Made } from "./make";
import type { Layout } from "./paths";
import type { Goal, Unpacked } from "./unpack";

const n = (count: number) => count.toLocaleString("en-US");
export const countFiles = (count: number): string => `${n(count)} ${count === 1 ? "file" : "files"}`;
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const quoted = (path: string) => path ? `“${leaf(path)}”` : "the workspace folder";
const both = (parts: string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** "12 files in 3 folders · 9.8 MB unpacked" */
export function insideLine(layout: Layout): string {
  const size = layout.items.reduce((sum, item) => sum + item.entry.size, 0), folders = layout.folders.length - (layout.top ? 1 : 0);
  return `${countFiles(layout.items.length)}${folders > 0 ? ` in ${n(folders)} ${folders === 1 ? "folder" : "folders"}` : ""} · ${formatBytes(size)} unpacked`;
}

/** What the zip has that the folder it came from before does not, and what that means. */
export function hereLines(here: Here, folder: string): { title: string; sub: string } {
  const place = here.base === folder ? "this folder" : quoted(here.base), all = here.states.length, more = here.changed + here.unsure + here.fresh;
  if (!more) return { title: "Nothing new in this zip", sub: all === 1 ? `Its file is already in ${place}, unchanged.` : `All ${countFiles(all)} are already in ${place}, unchanged.` };
  const count = (many: number, word: string) => many ? [`${n(many)} ${many === 1 ? "is" : "are"} ${word}`] : [], late = here.changed + here.unsure;
  const what = both([...count(here.fresh, "new"), ...count(here.changed, "changed"), ...count(here.unsure, "too large to compare")]);
  return {
    title: here.same ? `${n(here.same)} of these ${countFiles(all)} ${here.same === 1 ? "is" : "are"} already in ${place}, unchanged` : `You have an earlier ${place}`,
    sub: `${what}.${late === 0 ? "" : late === 1 && !here.fresh ? " It goes beside yours, with a number." : ` ${here.changed ? "A changed file goes" : "Those go"} beside yours, with a number.`}`,
  };
}
export const addLabel = (here: Here): string => {
  const count = here.fresh + here.changed + here.unsure;
  return `Unpack ${n(count)} ${here.changed + here.unsure === 0 ? "new" : here.fresh ? "new or changed" : "changed"}`;
};

export function goalLine(goal: Goal, name: string): string {
  if (goal.kind === "file") return `Goes beside the zip as “${name}”`;
  return `Goes into a new folder, “${name}”, beside the zip`;
}

export const programLine = (count: number, all: number): string => count === 0 ? "" : all === 1 ? "This is a program. Open it only if you trust who sent it."
  : `${n(count)} of these ${count === 1 ? "is a program" : "are programs"}. Open ${count === 1 ? "it" : "them"} only if you trust who sent this.`;

export function unpackedWords(out: Unpacked, total: number, goal: Goal): Pick<JobResult, "said" | "missed"> {
  const missed = out.failed.length ? { missed: `${countFiles(out.failed.length)} ${out.failed.length === 1 ? "was" : "were"} not unpacked` } : {};
  if (!out.files) return { said: out.stopped ? "Stopped. Nothing was unpacked." : total ? "Nothing was unpacked." : `Made the folder ${quoted(out.at ?? "")}. The zip holds no files.`, ...missed };
  const count = out.files === total ? countFiles(out.files) : `${n(out.files)} of ${countFiles(total)}`;
  const said = [goal.kind === "file" ? `Unpacked ${quoted(out.at ?? "")} beside the zip.` : `Unpacked ${count} into ${quoted(out.at ?? "")}.`];
  if (out.stopped) said.push("Stopped before the rest.");
  if (goal.kind === "add" && out.numbered) said.push(`${out.numbered === 1 ? "1 has a number in its name" : `${n(out.numbered)} have a number in their names`}, beside yours.`);
  const programs = programLine(out.programs, out.files);
  if (programs) said.push(programs);
  return { said: said.join(" "), ...missed };
}

/** "node_modules, .DS_Store and 2 protected files" */
export function outWords(out: ReadonlyMap<string, number>): string {
  return both([...out].map(([what, count]) => what === "links" ? `${n(count)} ${count === 1 ? "link" : "links"}` : what === "protected files" ? `${n(count)} protected ${count === 1 ? "file" : "files"}` : what));
}
/** `where`: the folder it went to, when that is not the one on screen. */
export function madeWords(made: Made, where?: string): Pick<JobResult, "said" | "missed"> {
  const said = [`Made ${quoted(made.path)}${where === undefined ? "" : ` in ${quoted(where)}`} from ${countFiles(made.files)}: ${made.after < made.before ? `${formatBytes(made.after)} instead of ${formatBytes(made.before)}.` : `${formatBytes(made.after)}. Files like these don’t get smaller.`}`];
  if (made.out.size) said.push(`Left out: ${outWords(made.out)}.`);
  return { said: said.join(" "), ...(made.failed.length ? { missed: `${countFiles(made.failed.length)} could not be read and ${made.failed.length === 1 ? "is" : "are"} not in the zip` } : {}) };
}
