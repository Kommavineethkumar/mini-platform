// Say no to cookie notices (Labs, `labsNotices`; docs/design/cookie-notices.md), the pure part: what the Browser sends into the page,
// how it reads the answers, and what is kept. The page is not Mini's and can replace anything the script uses, so every answer is
// checked here before use.
import page from "./notices.page.js?raw";
import tools from "./noticeTools.page.js?raw";
import words from "./noticeWords.page.js?raw";
import type { LeftWhy } from "./noticeText";

/** How long a page is watched for a notice, each time it is opened, finishes loading or comes to the front. */
export const WATCH_MS = 10_000;

/** `none`: no notice. `left`: there is one, and Mini did not answer it. `leaving`: about to press a button that opens another page. */
export type NoticeState = "looking" | "pressing" | "leaving" | "done" | "left" | "none";
export interface NoticeAnswer { id: string; state: NoticeState; why?: LeftWhy; how: "no" | "choices"; host: string; over: boolean }

const STATES: ReadonlySet<unknown> = new Set<NoticeState>(["looking", "pressing", "leaving", "done", "left", "none"]);
const WHY: ReadonlySet<unknown> = new Set<LeftWhy>(["nochoice", "stuck", "unsure", "yours"]);

const random = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, "0")).join("");
/** A name no page can guess, new each time the Browser starts. */
export const newNoticeKey = (): string => `_mn${random(12)}`;

const slim = (s: string) => s.replace(/^\s*(?:\/\/.*|\/\*\*[^\n]*\*\/)$/gm, "").replace(/\n+/g, "\n").trim();
let text: { page: string; tools: string; words: string } | undefined;

/** Put the script in the page. Each document gets a name of its own, so an answer of the page before is known for what it is. */
export function noticeInstall(key: string): string {
  text ??= { page: slim(page), tools: slim(tools), words: slim(words) };
  return `(function(){try{return (${text.page})(${JSON.stringify(key)},${JSON.stringify({ ms: WATCH_MS, id: random(8) })},${text.words},${text.tools})===true}catch(e){return false}})()`;
}

type Call = "say" | "stop" | "bringBack" | "open";
/** Ask the script in the page. `null`: it is not there (a new document). */
export const noticeCall = (key: string, call: Call, arg = false): string =>
  `(function(){try{var t=window[${JSON.stringify(key)}];return t?t.${call}(${arg}):null}catch(e){return null}})()`;

export function readNotice(v: unknown): NoticeAnswer | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Record<string, unknown>;
  if (typeof a.id !== "string" || !/^[0-9a-f]{16}$/.test(a.id) || !STATES.has(a.state) || typeof a.host !== "string" || a.host.length > 260) return null;
  return { id: a.id, state: a.state as NoticeState, ...(WHY.has(a.why) ? { why: a.why as LeftWhy } : {}), how: a.how === "choices" ? "choices" : "no", host: a.host.toLowerCase(), over: a.over === true };
}

// ---------------------------------------------------------------- what is kept

/** Kept on this device, per workspace: how many notices were answered, the sites Mini leaves alone, and that it explained itself. */
export interface NoticeStore { answered: number; off: string[]; told: boolean }
export const NOTICE_SITES_MAX = 500;
export const emptyNotices = (): NoticeStore => ({ answered: 0, off: [], told: false });

export function readNoticeStore(raw: unknown, isSite: (s: string) => boolean): NoticeStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyNotices();
  const r = raw as Record<string, unknown>;
  const n = r.answered;
  return {
    answered: typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0,
    off: Array.isArray(r.off) ? [...new Set(r.off.filter((s): s is string => typeof s === "string" && isSite(s)))].slice(-NOTICE_SITES_MAX) : [],
    told: r.told === true,
  };
}
export const withSiteOff = (s: NoticeStore, site: string, off: boolean): NoticeStore =>
  s.off.includes(site) === off ? s : { ...s, off: off ? [...s.off, site].slice(-NOTICE_SITES_MAX) : s.off.filter((x) => x !== site) };
