// How a record of an app made in Builder says that its work is finished, for the app and Mini alike. Pure.
/** A field as the app declares it. `options`: what a choice can be, in order. */
export interface StatusFieldFrom { name: string; type: string; options?: readonly string[] }
export type StatusField = { name: string; kind: "choice"; options: readonly string[] } | { name: string; kind: "yesno" };
/** What a status field can hold. */
export type StatusValue = string | boolean;

const plain = (s: string): string => s.replace(/[\s_-]+/g, " ").trim().toLowerCase();
const DONE = /^(?:all )?(?:done|complete|completed|finished|closed|resolved|solved|fixed|shipped|delivered|released|published|paid|returned|received|sorted|won|hired|over)$/;
const STATUS = /^(?:status|state|stage|progress|step|column)$/;
/** An option that says the work is finished. "Not done" is not one. */
export const saysDone = (option: string): boolean => DONE.test(plain(option));

/**
 * The field of a table that says how far its work is, as a Board's columns do: a choice called status or stage with an option that
 * says it is finished, else any choice with one, else a yes or no called done. Null when a record has no such state.
 */
export function statusFieldOf(fields: readonly StatusFieldFrom[]): StatusField | null {
  const choices = fields.filter((f) => f.type === "choice" && (f.options?.length ?? 0) >= 2 && f.options?.some(saysDone));
  const choice = choices.find((f) => STATUS.test(plain(f.name))) ?? choices[0];
  if (choice?.options) return { name: choice.name, kind: "choice", options: choice.options };
  const yes = fields.find((f) => f.type === "yesno" && saysDone(f.name));
  return yes ? { name: yes.name, kind: "yesno" } : null;
}
