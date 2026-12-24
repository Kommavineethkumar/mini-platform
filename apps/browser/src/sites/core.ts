// `coding.page` (@mini/sdk/site), the Browser's pure half: what a page on this computer and the engine's log said, as errors a person
// building the page can go to. A page can write anything into its own log, so words are cleaned, cut and covered where they look like
// a secret, and a place is only a name to look for in the Editor's own workspace.
import { maskedText } from "@mini/kit/src/secretCover";
import type { SiteError } from "@mini/sdk/site";
import { builtFrom } from "../partcode/core";
import type { ConsoleEntry } from "../webview";

export interface Said { words: string; times: number; /** The served file and line it came from. */ from?: { url: string; line: number }; /** The file, when the words or the build's own message name it. */ path?: string; line?: number; column?: number }
export interface Overlay { words: string; place: string }

const FILE = String.raw`(?:[A-Za-z]:)?[\w@.~+()[\]\\/-]*[\w)\]]\.(?:[cm]?[jt]sx?|vue|svelte|astro|css|scss|sass|less|html?|mdx?)`;
const PLACED = new RegExp(String.raw`(?:^|[\s("'\`])(${FILE}):(\d+)(?::(\d+))?`);
const NAMED = new RegExp(String.raw`(?:^|[\s("'\`])(${FILE}): [^\n]*\((\d+):(\d+)\)`);
/** What a framework adds after the error itself, each time. */
const ECHO = /^(?:The above error occurred in|An error occurred in the <|Consider adding an error boundary|React will try to recreate this component tree|\[vite\] (?:Internal Server Error|Failed to reload|failed to load))/i;
const SENT = /(?:^|\n)\s*(?:at .+|[^\s@]*@\S+:\d+:\d+)\s*(?=\n|$)/g;

/** "TypeError: x is undefined", without the log's own words around it, its styling and its stack. */
export function plainWords(raw: string): string {
  const s = raw.replace(/^Uncaught (?:\(in promise\) )?(?:Error: (?=\w*Error\b))?/, "").replace(/^Unhandled promise rejection: /, "").replace(SENT, "")
    // One engine adds the whole served statement to its own words: "plans.mapp is not a function. (In 'plans.mapp((plan) => …".
    .replace(/\. \(In '[\s\S]*$/, "")
    .replace(/%c([^%]*?)(?=%c|$)/g, "$1").replace(/%[sdifoOj]/g, "").replace(/^(?:Warning|Error): (?=\S)/, "").replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();
  return maskedText(s);
}

/** The place a message names itself: "src/App.tsx:12:5", or "src/App.tsx: Unexpected token (12:5)". */
export function placeInWords(raw: string): Pick<Said, "path" | "line" | "column"> | null {
  const m = NAMED.exec(raw) ?? PLACED.exec(raw);
  if (!m?.[1] || /\/node_modules\/|^https?:|^\/\//.test(m[1])) return null;
  // Its own address is not a file: "http://localhost:5173/src/App.tsx:3" is the served file, which the log names better.
  return raw.includes(`//${m[1]}`) ? null : { path: m[1], line: Number(m[2]), ...(m[3] ? { column: Number(m[3]) } : {}) };
}

const LIBRARY = /\/node_modules\/|\/@vite\/|\/@react-refresh|\/@id\/|^(?:chrome|moz|safari-web)-extension:/;

/** The errors the page has had since `since` (its last load or new code), each once, and what the build shows over the page first. */
export function saidSince(entries: readonly ConsoleEntry[], since: number, overlay: Overlay | null, origin: string): Said[] {
  const out: Said[] = [];
  const add = (s: Omit<Said, "times">) => {
    if (!s.words) return;
    const same = out.find((x) => x.words === s.words && x.path === s.path && x.line === s.line && x.from?.url === s.from?.url && x.from?.line === s.from?.line);
    if (same) same.times++; else out.push({ ...s, times: 1 });
  };
  if (overlay) {
    const at = placeInWords(overlay.place) ?? placeInWords(overlay.words), lines = overlay.words.split("\n").map((l) => l.trim()).filter(Boolean);
    // The first line that says what is wrong, without the file and the place, which stand beside it.
    const line = lines.find((l) => !/^(?:Transform|Build|Compil\w*) failed\b|^\W*$/i.test(l)) ?? lines[0] ?? "";
    add({ words: plainWords(line.replace(new RegExp(`^${FILE}: `), "").replace(/ \(\d+:\d+\)$/, "").replace(/^\[[A-Z_]+\] /, "")), ...at });
  }
  for (const e of entries) {
    if (e.level !== "error" || e.ts < since || ECHO.test(e.text.trim())) continue;
    const words = plainWords(e.text);
    // Said over the page already.
    if (overlay && (overlay.words.includes(words) || /^\[?(?:vite|plugin)/i.test(words))) continue;
    const url = e.source && e.line && !LIBRARY.test(e.source) && e.source.startsWith(`${origin}/`) ? e.source : null;
    add({ words, ...(url && e.line ? { from: { url, line: e.line } } : placeInWords(e.text)) });
  }
  return out;
}

/** As the link carries them. `real`: for each, the file its served place comes from, when the page's server said. */
export const errorsOf = (said: readonly Said[], real: readonly ({ file: string; base?: string; line: number } | null)[]): SiteError[] => said.map((s, i) => {
  const r = real[i], times = s.times > 1 ? { times: s.times } : {};
  if (s.path) return { words: s.words, path: s.path, ...(s.line ? { line: s.line, ...(s.column ? { column: s.column } : {}) } : {}), ...times };
  const path = r && !LIBRARY.test(r.file) ? builtFrom(r.file, r.base) : "";
  return { words: s.words, ...(path && r ? { path, line: r.line } : {}), ...times };
});

/** "localhost:5173/pricing", without what follows a "?". */
export const addressOf = (url: string): string => { try { const u = new URL(url); return `${u.host}${u.pathname === "/" ? "" : decodeURI(u.pathname)}`; } catch { return ""; } };
