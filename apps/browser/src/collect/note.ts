// Save what's on this page (`labsCollect`): the note left in the folder, so that it still explains itself a year later: where the
// files are from, when, and what each was called on the page. Files' lab "Folder notes" shows a README.md at the top of its folder. The
// words come from a web page, so nothing in them may turn into markup. Pure.
import { MONTHS, sayDate } from "@mini/sdk/days";
export const NOTE_NAME = "README.md";
export interface NoteRow { name: string; said: string; leaf: string }
export interface NotePage { title: string; url: string | null; at: Date }

const plain = (s: string, max = 160): string => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this takes out.
  const one = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim(), cut = [...one].length > max ? `${[...one].slice(0, max).join("").trimEnd()}…` : one;
  return cut.replace(/([\\`*_[\]<>|~#!])/g, "\\$1").replace(/:\/\//g, ":\u200b//");
};
const address = (url: string) => url.replace(/[\s()<>[\]"`\\*_~|]/g, (c) => (c === "(" ? "%28" : c === ")" ? "%29" : c === "*" ? "%2A" : c === "_" ? "%5F" : c === "~" ? "%7E" : encodeURIComponent(c)));
const day = (d: Date) => sayDate(d.getDate(), MONTHS[d.getMonth()] ?? "", d.getFullYear());
const host = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return "the web"; } };

function table(rows: readonly NoteRow[]): string {
  const theirs = rows.some((r) => r.leaf && r.leaf !== r.name), line = (r: NoteRow) => `| ${plain(r.name)} | ${plain(r.said) || " "} |${theirs ? ` ${plain(r.leaf) || " "} |` : ""}`;
  return [`| File | On the page |${theirs ? " Its name there |" : ""}`, `| --- | --- |${theirs ? " --- |" : ""}`, ...rows.map(line)].join("\n");
}
const from = (p: NotePage) => (p.url ? `[${plain(p.title) || host(p.url)}](${address(p.url)}) (${host(p.url)})` : plain(p.title) || "a page");

/** A new note for a folder. */
export const noteText = (folder: string, page: NotePage, rows: readonly NoteRow[]): string =>
  `# ${plain(folder)}\n\nSaved from ${from(page)} on ${day(page.at)}.\n\n${table(rows)}\n`;
/** The same note with what was added on another day under it. What a person wrote in it stays. */
export const noteWith = (before: string, page: NotePage, rows: readonly NoteRow[]): string =>
  `${before.replace(/\s+$/, "")}\n\n## Added on ${day(page.at)}\n\nFrom ${from(page)}.\n\n${table(rows)}\n`;
/** The note in this folder is one of these notes, from the same page. */
export const isOurs = (text: string, page: NotePage): boolean => !!page.url && /^Saved from \[/m.test(text) && text.includes(`](${address(page.url)})`);
/** What the note is called where the folder has a README of its own already. */
export const besideName = (page: NotePage): string => `Saved from ${page.url ? host(page.url) : "a page"}.md`;
