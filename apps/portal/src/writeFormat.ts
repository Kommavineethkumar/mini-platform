// The small marks a text box can put around what is selected (AnnouncementForm.tsx). Pure: text and selection in, text and selection out.
export type Format = "bold" | "italic" | "list" | "link";
export interface Formatted { text: string; from: number; to: number }

const around = (text: string, from: number, to: number, mark: string, blank: string): Formatted => {
  const n = mark.length, picked = text.slice(from, to);
  // Pressed again, it takes the marks off.
  if (picked.length >= 2 * n && picked.startsWith(mark) && picked.endsWith(mark)) return { text: text.slice(0, from) + picked.slice(n, -n) + text.slice(to), from, to: to - 2 * n };
  if (from >= n && text.slice(from - n, from) === mark && text.slice(to, to + n) === mark) return { text: text.slice(0, from - n) + picked + text.slice(to + n), from: from - n, to: to - n };
  // The spaces at the ends stay outside, or the marks are read as letters.
  const lead = /^\s*/.exec(picked)?.[0].length ?? 0, tail = picked.trim() ? /\s*$/.exec(picked)?.[0].length ?? 0 : 0, words = picked.slice(lead, picked.length - tail) || blank, at = from + (picked.trim() ? lead : picked.length);
  return { text: `${text.slice(0, at)}${mark}${words}${mark}${text.slice(picked.trim() ? to - tail : to)}`, from: at + n, to: at + n + words.length };
};

export function formatWith(text: string, start: number, end: number, format: Format): Formatted {
  const from = Math.max(0, Math.min(start, end, text.length)), to = Math.min(text.length, Math.max(start, end));
  if (format === "bold") return around(text, from, to, "**", "bold words");
  if (format === "italic") return around(text, from, to, "_", "words");
  if (format === "link") {
    const picked = text.slice(from, to).trim(), web = /^https?:\/\/\S+$/.test(picked), words = picked && !web ? picked : "words to press", address = web ? picked : "https://";
    const out = `[${words}](${address})`, at = web || !picked ? from + 1 : from + words.length + 3;
    return { text: text.slice(0, from) + out + text.slice(to), from: at, to: at + (web || !picked ? words.length : address.length) };
  }
  const top = text.lastIndexOf("\n", from - 1) + 1, next = text.indexOf("\n", Math.max(to - (to > from && text[to - 1] === "\n" ? 1 : 0), top)), bottom = next < 0 ? text.length : next;
  const lines = text.slice(top, bottom).split("\n"), on = lines.every((l) => /^\s*- /.test(l));
  const out = lines.map((l) => (on ? l.replace(/^(\s*)- /, "$1") : /^\s*- /.test(l) || (!l.trim() && lines.length > 1) ? l : l.replace(/^(\s*)/, "$1- "))).join("\n");
  // A list needs an empty line over it, or it is read as part of the sentence before.
  const gap = !on && top > 0 && text.slice(0, top).trim() !== "" && !/\n\s*\n$/.test(text.slice(0, top)) && !/(^|\n)\s*- [^\n]*\n$/.test(text.slice(0, top)) ? "\n" : "";
  return { text: text.slice(0, top) + gap + out + text.slice(bottom), from: top + gap.length + (from === to ? out.length : 0), to: top + gap.length + out.length };
}
