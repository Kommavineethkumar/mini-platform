// Dark websites (Labs, `labsDarkPages`; docs/design/dark-pages.md): what the Browser sends into a page and how it reads the
// answers. The page is not Mini's and can replace anything the script uses, so every answer is checked here before use.
import source from "./darkPage.page.js?raw";

/** Where a page is: still being looked at, turned by its own colours, turned by one filter, dark by itself, or put aside for the printer. */
export type DarkMode = "wait" | "colours" | "filter" | "own" | "paper";
export interface DarkState { mode: DarkMode }
export interface Rgb { r: number; g: number; b: number; a: number }
/** `ground`: Mini's own dark ground. `slice`: how long the script works before it lets the page go on, in milliseconds. */
export interface DarkOptions { ground: Rgb; slice: number; test?: boolean }

/** The script's name in the page. The same in every Browser view, so a page that moves to another view is not turned twice. */
export const DARK_KEY = "__miniDarkPage";
export const SLICE_MS = 12;
/** Mini's ground where its theme gives none that a page can stand on (glass, a coloured pack). */
export const GROUND: Rgb = { r: 24 / 255, g: 24 / 255, b: 27 / 255, a: 1 };

/** The ground from a drawn colour of Mini's own (`rgb(24, 24, 27)`), when it is solid and dark but not black; else the usual one. */
export function groundOf(drawn: string): Rgb {
  const m = /^rgb\((\d{1,3}), (\d{1,3}), (\d{1,3})\)$/.exec(drawn.trim());
  if (!m) return GROUND;
  const [r, g, b] = [m[1], m[2], m[3]].map((v) => Number(v) / 255) as [number, number, number];
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
  return hi <= 0.2 && lo >= 0.05 && hi - lo <= 0.06 ? { r, g, b, a: 1 } : GROUND;
}

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** The engine kept the page behind Mini's ground until now (assets/automation/page-dark-start.js): the script has taken over. */
const LET_GO = "var w=window.__miniDarkStart;if(typeof w==='function')w();";
export const letGoScript = () => `(function(){try{${LET_GO}}catch(e){}return null})()`;

let slim: string | null = null;
/** Put the script in the page, or find it there. Answers its state, or null when the page did not let it in. */
export function installScript(opt: DarkOptions, key = DARK_KEY): string {
  slim ??= source.replace(/^\s*(?:\/\/.*|\/\*\*[^\n]*\*\/)$/gm, "").replace(/\n+/g, "\n").trim();
  return `(function(){try{var d=document,t=String(d.contentType||"");if(!d.documentElement||!/^(?:text\\/(?:html|plain)|application\\/xhtml\\+xml)$/.test(t))return {mode:"own"};(${slim})(${json(key)},${json(opt)});${LET_GO}return window[${json(key)}].state()}catch(e){return null}})()`;
}

type Call = "state" | "pause" | "resume" | "stop";
/** Ask the script in the page. `null` when it is not there: a new document, or one that was never turned. */
export function callScript(call: Call, key = DARK_KEY): string {
  return `(function(){try{var t=window[${json(key)}];return t?t.${call}():null}catch(e){return null}})()`;
}

const MODES: readonly string[] = ["wait", "colours", "filter", "own", "paper"];
export function readDark(v: unknown): DarkState | null {
  const mode = v && typeof v === "object" ? (v as Record<string, unknown>).mode : undefined;
  return typeof mode === "string" && MODES.includes(mode) ? { mode: mode as DarkMode } : null;
}
