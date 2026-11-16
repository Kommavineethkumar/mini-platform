/** Local snippets and symbols available to the command palette. */
export interface Snippet { id: string; title: string; text: string }
export interface SymbolEntry { name: string; value: string; aliases: string[] }

export const BUILTIN_SNIPPETS: readonly Snippet[] = [
  { id: "date", title: "Today's date", text: "{date}" },
  { id: "datetime", title: "Current date and time", text: "{datetime}" },
  { id: "clipboard", title: "Clipboard contents", text: "{clipboard}" },
];

export const SYMBOLS: readonly SymbolEntry[] = [
  { name: "Smile", value: "😄", aliases: [":smile", "happy"] },
  { name: "Grinning face", value: "😀", aliases: [":grin", "happy"] },
  { name: "Heart", value: "❤️", aliases: [":heart", "love"] },
  { name: "Thumbs up", value: "👍", aliases: [":thumbsup", "yes"] },
  { name: "Party", value: "🎉", aliases: [":tada", "celebration"] },
  { name: "Check mark", value: "✓", aliases: ["check", "tick"] },
  { name: "Right arrow", value: "→", aliases: ["->", "arrow"] },
  { name: "Left arrow", value: "←", aliases: ["<-", "arrow"] },
  { name: "Command", value: "⌘", aliases: ["cmd", "command"] },
  { name: "Option", value: "⌥", aliases: ["alt", "option"] },
  { name: "Shift", value: "⇧", aliases: ["shift"] },
  { name: "Ellipsis", value: "…", aliases: ["..."] },
];

const KEY = "mini.palette.snippets.v1";

export function readSnippets(): Snippet[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is Snippet =>
      entry !== null && typeof entry === "object" && typeof entry.id === "string" &&
      typeof entry.title === "string" && typeof entry.text === "string");
  } catch { return []; }
}

export function saveSnippets(snippets: Snippet[]): void {
  localStorage.setItem(KEY, JSON.stringify(snippets));
}

export function expandSnippet(text: string, now: Date, clipboard: string): string {
  const values: Record<string, string> = {
    date: now.toLocaleDateString(), time: now.toLocaleTimeString(),
    datetime: now.toLocaleString(), clipboard,
  };
  return text.replace(/\{(date|time|datetime|clipboard)\}/g, (_, key: string) => values[key] ?? "");
}
