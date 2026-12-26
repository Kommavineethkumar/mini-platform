// What the app says about a change, in one or two sentences: the same words for the view, the Agent and the launcher. Pure.
import { capital, type Line, lineAmount, lineText, type Put } from "./shopping";

export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "a, b and c" */
export function listed(names: readonly string[]): string {
  const all = [...new Set(names)];
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}
/** Long lists are cut, and say so. */
const few = (names: readonly string[], max = 6): string => { const all = [...new Set(names)]; return all.length > max ? `${all.slice(0, max).join(", ")} and ${all.length - max} more` : listed(all); };

export const leftOutText = (names: readonly string[]): string => (names.length ? `Left out, because you always have ${new Set(names).size === 1 ? "it" : "them"}: ${few(names)}.` : "");

export const atHomeText = (names: readonly string[]): string => (names.length ? `At home already: ${few(names)}.` : "");

/** After typing something onto the list. */
export function typedText(p: Put, list = "your list"): string {
  const [one] = p.lines, already = p.already.length ? `${p.lines.length ? "Already there: " : ""}${few(p.already.map((l) => l.name))}${p.lines.length ? "." : ` ${p.already.length === 1 ? "is" : "are"} already on ${list}.`}` : "";
  const added = p.lines.length === 1 && one ? oneText(one, p.fresh === 1) : p.lines.length ? `Added ${counted(p.lines.length, "thing")}.` : "";
  return [added, already].filter(Boolean).join(" ");
}
const oneText = (l: Line, fresh: boolean): string => (fresh ? `Added ${lineText(l)}.` : `Added to ${l.name}: ${lineAmount(l)} in all.`);

/** After putting what dishes need on the list. */
export function neededText(p: Put, dishes: readonly string[], there: readonly string[], leftOut: readonly string[], atHome: readonly string[] = []): string {
  const added = !dishes.length ? "" : p.lines.length ? `Added ${counted(p.lines.length, "thing")} for ${dishes.length === 1 ? dishes[0] : counted(new Set(dishes).size, "dish", "dishes")}.` : `Nothing to buy for ${few(dishes)}.`;
  return [added, there.length ? `${capital(few(there))} ${new Set(there).size === 1 ? "was" : "were"} already on your list.` : "", atHomeText(atHome), leftOutText(leftOut)].filter(Boolean).join(" ");
}
