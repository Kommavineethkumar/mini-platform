// A page that cannot be checked, in words: what stands in the way, what the person can do, when the page was last really seen, and
// when any of it is worth a notice. The list says it at once. A notice waits until it is sure or until it matters, names every page
// it is about, and comes at most once an hour, so one bad hour is one notice and not ten. Pure.
import { cut, hostName } from "./page";
import { lasting } from "./health";
import { DAY, HOUR, MINUTE, tellsPerson, type Problem, type ProblemCode, type Watch } from "./types";

/** What the one button does, on a press. open: the page in a tab. pick: the same, to pick the part again. follow: watch the page the address leads to. address: change the watch's address. again: check now. settings: the Browser's permissions. model: Settings, Models. */
export type Fix = "open" | "pick" | "follow" | "address" | "again" | "settings" | "model";
export interface Trouble {
  code: ProblemCode;
  /** One line, for a list and a notice. */
  title: string;
  /** What happened, in one sentence. */
  says: string;
  /** The one thing to do, or that there is nothing to do. */
  todo: string;
  fix?: { do: Fix; label: string };
}

type Words = readonly [title: string, says: string, todo: string, fix?: Fix];
const LABEL: Record<Fix, string> = { open: "Open page", pick: "Pick again", follow: "Watch the new page", address: "Change address", again: "Check now", settings: "Open settings", model: "Open settings" };
const LOOK = "Open the page to look for yourself.";
const KEEPS = "You don’t need to do anything. Mini keeps trying.";

/** `{site}` is the site's name. A sentence stays true for every way a code can come about. */
const WORDS: Record<ProblemCode, Words> = {
  no_connection: ["No connection", "This computer could not reach any site.", "Mini checks again when the connection is back."],
  offline: ["{site} did not answer", "The site did not answer.", KEEPS, "again"],
  no_site: ["{site} can’t be found", "Mini found no site with this name.", "Mini keeps trying. If this goes on, check the address.", "address"],
  unsafe: ["Mini could not trust {site}", "The site’s security certificate is not right, so Mini stopped before opening the page.", "Check that this computer’s date and time are right. If they are, only the site can fix this.", "again"],
  slow: ["{site} took too long", "The page did not finish opening, so Mini stopped waiting.", KEEPS, "again"],
  site_error: ["{site} is not working right now", "The site is not working right now.", KEEPS, "again"],
  gone: ["This page is gone", "There is no page at this address any more.", "Open it to make sure, or remove the watch.", "open"],
  moved: ["This page moved", "The address leads to another page now.", "If that is the page you want, watch it instead.", "follow"],
  refused: ["{site} does not let Mini in", "The site does not let Mini read this page in the background.", LOOK, "open"],
  human_check: ["{site} checks that you are a person", "The site shows a check before the page. Mini never answers those.", LOOK, "open"],
  slow_down: ["{site} asked Mini to wait", "The site asked to be checked less often.", "You don’t need to do anything. Mini waits as long as it asked."],
  sign_in: ["{site} asks for a sign-in", "This page needs a sign-in, and Mini checks pages without yours.", "Open it and choose Watch this page there, to use your sign-in.", "open"],
  not_a_page: ["This is a file, not a page", "This address is a file, not a page.", "Open it to look for yourself, or watch the page that links to it.", "open"],
  too_large: ["This page is too large to check", "The page is too large to check.", LOOK, "open"],
  empty: ["The page came back empty", "The page came back without any words on it.", "Mini keeps trying. Open the page to see if it works for you.", "open"],
  looks_wrong: ["Much of the page is missing", "The page came back with much less on it than usual.", "Mini keeps trying. Open the page to see if it works for you.", "open"],
  part_gone: ["The part you watch is not on the page", "The page opens, but the part you picked is not there, or Mini can’t tell which it is.", "Open the page and pick the part again.", "pick"],
  table_gone: ["The table is not on the page", "The page opens, but the table that Mini keeps up to date is not there.", "Open the page to see what became of it. If it looks different now, set the table up again from there.", "open"],
  not_public: ["This page is not on the public web", "This address is not on the public web.", "Mini checks only public pages by itself. Open this one to look for yourself.", "open"],
  never_kept: ["This page leads to a site Mini never keeps", "The page is on a site whose pages Mini never keeps, or leads to one.", LOOK, "open"],
  blocked: ["Your organisation does not allow this page", "Your organisation’s rules do not let Mini open this page.", "If you need it, ask your organisation."],
  not_allowed: ["Mini may not open pages by itself", "The Browser is not allowed to read web pages in the background.", "Allow it in the Browser’s permissions, and checks go on.", "settings"],
  mini_error: ["Mini could not read the page", "Something went wrong in Mini while it read the page.", "Mini keeps trying. Open the page to look for yourself.", "open"],
  no_model: ["Mini needs an AI service for this", "Mini needs an AI service to understand what to look for.", "Choose one in Settings, or put the exact words to look for in quotes.", "model"],
  no_price: ["Mini can’t tell which price it is", "Mini doesn’t find the price, or finds more than one that could be it.", LOOK, "open"],
  no_stock: ["Mini can’t tell if it can be bought", "The page doesn’t say whether it can be bought.", LOOK, "open"],
  other_money: ["{site} shows another currency", "The shop shows its price in another currency now, so Mini can’t compare it.", LOOK, "open"],
  no_posts: ["Mini finds no posts here", "Mini finds no list of posts on this page, and no feed.", "Mini keeps trying. Open the page to see where its posts are now.", "open"],
  model_failed: ["Your AI service did not answer", "Your AI service did not answer.", KEEPS, "again"],
};
/** One sentence for a person, and for an agent that tells them. */
export const problemWords = (p: ProblemCode): string => WORDS[p][1];

export function troubleOf(p: Pick<Problem, "code" | "to">, url: string): Trouble {
  const [title, says, todo, fix] = WORDS[p.code], site = hostName(url), to = p.code === "moved" && p.to ? placeOf(p.to) : "";
  const does = fix === "follow" && !to ? "open" : fix;
  const name = title.replace("{site}", site);
  return { code: p.code, title: name, says: to ? `The address leads to ${to} now.` : says, todo, ...(does ? { fix: { do: does, label: LABEL[does] } } : {}) };
}
/** "example.com/news": the address without what it may carry. The rest of it can hold a key or a name. */
const placeOf = (url: string): string => { try { const u = new URL(url); return cut(`${hostName(url)}${u.pathname.replace(/\/+$/, "")}`, 80); } catch { return ""; } };

// ------------------------------------------------------------------ when the page was last really seen

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
function ago(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / MINUTE), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : h < 24 ? `${h} h ago` : d === 1 ? "yesterday" : `${d} days ago`;
}
const clock = (at: number, now: number): string => {
  const d = new Date(at), time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
};

/** This long after the last one a check was missed, not only late. */
export const overdue = (w: Pick<Watch, "every" | "updatedAt" | "lastOkAt">, now: number): boolean => now - Math.max(w.lastOkAt ?? 0, w.updatedAt) > (2 * w.every + 15) * MINUTE;

/** Why a check that is due has to wait (core/backgroundLimits.ts `Hold`). */
export type Waits = "paused" | "offline" | "saving" | "memory" | "open" | "data" | "busy";
const WAITS: Record<Waits, string> = {
  paused: "Background work is paused.",
  offline: "Checks go on when this computer is online again.",
  saving: "Checks wait while the computer saves its battery.",
  memory: "Checks wait until the computer has more free memory.",
  open: "Another page is being checked first.",
  data: "Checks go on tomorrow. Today’s data for them is used up.",
  busy: "Checks wait until the computer is less busy.",
};

export interface Seen {
  /** Always there: "Checked 5 min ago", "Last checked yesterday", "Not checked yet". */
  checkedSays: string;
  /** Why checks were missed. */
  note?: string;
}
export function seenWords(w: Watch, now: number, waits?: Waits): Seen {
  const late = w.status === "on" && !w.problem && overdue(w, now);
  const current = w.status === "on" && !w.problem && !late;
  const checkedSays = w.lastOkAt === undefined ? "Not checked yet" : `${current ? "Checked" : "Last checked"} ${ago(w.lastOkAt, now)}`;
  if (late) return { checkedSays, note: waits ? WAITS[waits] : "Mini was closed or locked, background work was paused, or the computer was asleep." };
  if (current && w.gap && now - w.gap.to < DAY) return { checkedSays, note: `Not checked between ${clock(w.gap.from, now)} and ${clock(w.gap.to, now)}.` };
  return { checkedSays };
}

// ------------------------------------------------------------------ when it is worth a notice

/** What may pass by itself is left alone for longer than a few checks, never for more than a day. */
export const patience = (every: number): number => Math.min(DAY, Math.max(3 * HOUR, 4 * every * MINUTE));
/** Notices about pages that cannot be checked are this far apart, over all watches. */
export const APART = HOUR;
/** One reminder after the first notice; then the list alone says it. */
const REMIND = 7 * DAY;

export function worthNotice(w: Watch, now: number): boolean {
  const p = w.problem;
  // Without a connection no page can be reached, and the person sees that for themselves.
  if (!p || p.code === "no_connection" || w.status !== "on" || !tellsPerson(w)) return false;
  const stays = lasting(p.code), sure = stays ? p.code === "blocked" || p.n >= 2 : w.fails >= 3 && now - p.first >= patience(w.every);
  if (!sure) return false;
  const n = w.noticed;
  if (!n) return true;
  if (n.over) return now - n.at >= DAY; // a page that comes and goes says so once a day at most
  return (stays && !n.lasting) || (n.times < 2 && now - n.at >= REMIND);
}
export const noticed = (w: Watch, now: number): Watch["noticed"] => ({ at: now, lasting: !!w.problem && lasting(w.problem.code), times: w.noticed && !w.noticed.over ? w.noticed.times + 1 : 1 });

/** The one notice for all of them. The pages' names are their own words: short, and in quotes. */
export function troubleNotice(watches: readonly Watch[]): string {
  const first = watches[0];
  if (!first?.problem) return "";
  const name = (w: Watch, max: number) => `“${cut((w.title || hostName(w.url)).replace(/[“”]/g, '"'), max)}”`;
  const part = (first.part ?? first.table)?.name.replace(/[“”]/g, '"');
  if (watches.length === 1) { const t = troubleOf(first.problem, first.url); return `Mini can’t check ${part !== undefined ? `“${cut(part, 40)}” on ${name(first, 40)}` : name(first, 60)}. ${t.title}.`; }
  return `Mini can’t check ${watches.length} pages you watch: ${watches.slice(0, 3).map((w) => name(w, 30)).join(", ")}${watches.length > 3 ? " and more" : ""}.`;
}
