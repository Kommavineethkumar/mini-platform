// Test and fix (docs/design/builder-test.md): what a test looks at, and what it found in words a person knows. A test runs copies
// of the app out of sight at each size (testFrame.ts), adds what the smoke run and the checks know (app/smoke.ts, app/check.ts) and
// any error the person met while trying the app, and makes one line of a problem that is seen in several places. Pure.
import type { MadeFill } from "./testData";
import { problemWords } from "./app/problemWords";
import type { SmokeProblem } from "./app/engine";
import { isTestCode, testFailWords } from "./app/jobTests";
import type { SeenKind } from "./testFrame";

export type SizeId = "phone" | "tablet" | "wide" | "own";
export type Theme = "light" | "dark";
export interface Size { id: Exclude<SizeId, "own">; label: string; /** Laid out this wide and this high, in CSS pixels. */ px: number; tall: number }
export const SIZES: readonly Size[] = [
  { id: "phone", label: "Phone", px: 390, tall: 800 },
  { id: "tablet", label: "Tablet", px: 768, tall: 1000 },
  { id: "wide", label: "Wide", px: 1280, tall: 800 },
];
export const OWN_MIN = 320;
export const OWN_MAX = 1440;
/** Smaller than this, a part is reported as hard to tap: the smallest that Builder's own parts are drawn (app/blocks.ts). */
export const MIN_TAP = 28;
/** The narrowest size that is not a phone's: a finger is likely below it. */
export const TOUCH_UNDER = 600;
export const MAX_SEEN = 80;

/** One scale for every copy side by side, so a phone looks as much smaller than wide as it is. Never above 1.
 *  A copy drawn narrower than `least`, the room its name takes, still takes that much. */
export function fitScale(room: { w: number; h: number }, sizes: readonly { px: number; tall: number }[], o: { gap: number; edge: number; under: number; least?: number }): number {
  if (!sizes.length) return 0;
  const w = room.w - o.gap * (sizes.length - 1) - o.edge * sizes.length;
  const h = room.h - o.under - o.edge;
  const down = h / Math.max(...sizes.map((s) => s.tall)), least = o.least ?? 0;
  let s = Math.min(1, down, w / sizes.reduce((n, x) => n + x.px, 0));
  for (let k = 0; k < sizes.length; k++) {
    const small = sizes.filter((x) => x.px * s < least), rest = sizes.filter((x) => x.px * s >= least);
    if (!small.length || !rest.length) break;
    s = Math.min(s, (w - small.length * least) / rest.reduce((n, x) => n + x.px, 0));
  }
  return s > 0 && Number.isFinite(s) ? s : 0;
}

export type Kind = SeenKind | "vanish" | "error" | "start" | "check" | "chart" | "example" | "job";
export type Severity = "broken" | "hard" | "minor";
export const SEVERITY_WORD: Record<Severity, string> = { broken: "Doesn't work", hard: "Hard to use", minor: "Could be better" };

/** What the look with a keyboard and a screen reader found (app/ease.ts) that the copies do not see for themselves. */
const EASE: Readonly<Record<string, readonly [says: string, means: string, severity: Severity]>> = {
  "ease.reach": ["can be pressed with a mouse only", "Somebody who works with the keyboard can't get to it, and a screen reader does not say that it can be pressed.", "hard"],
  "ease.keys": ["does nothing when Enter is pressed", "Somebody who works with the keyboard gets there and can't go on.", "hard"],
  "ease.dialog": ["is hard to use from the keyboard", "Somebody who works with the keyboard or a screen reader may not get into it, or not out of it.", "hard"],
  "ease.ring": ["looks the same when the keyboard is on it", "Somebody who works with the keyboard can't see where they are.", "hard"],
  "ease.lost": ["loses the keyboard's place when it is pressed", "Somebody who works with the keyboard starts at the top of the page again.", "hard"],
  "ease.said": ["is not said by a screen reader", "Somebody who can't see the screen does not hear that it worked.", "hard"],
  "ease.state": ["does not say its state", "A screen reader can't say whether it is on, chosen or done.", "hard"],
  "ease.picture": ["A picture has no words", "Somebody who can't see it does not hear what it shows.", "minor"],
  "ease.order": ["is out of order for the Tab key", "The keyboard jumps about on the page.", "minor"],
  "ease.heading": ["A screen has no heading", "A screen reader can't say what the screen is.", "minor"],
  // Its empty, waiting and failed screens (app/clear.ts).
  "clear.failed": ["does not say well that it failed", "Without a connection, or when the answer does not come, people can't tell what happened or what to do.", "hard"],
  "clear.wait": ["does not say that it is waiting", "On a slow connection it looks as if nothing happened, and people press again.", "hard"],
  "clear.again": ["can't be tried again after it failed", "People have to close the app and open it again.", "hard"],
  "clear.raw": ["is a word of the code, on the page", "It means nothing to the people who use the app.", "hard"],
  "clear.blank": ["is empty and does not say so", "Somebody who opens the app for the first time sees a gap and can't tell what goes there.", "hard"],
  "clear.none": ["A search that finds nothing leaves a gap", "People can't tell whether nothing matches or something is broken.", "minor"],
  "clear.wrong": ["A search that finds nothing says that the app is empty", "People may think that what they kept is gone.", "hard"],
  "clear.start": ["The empty screen has no way to begin", "Somebody who opens the app for the first time can't tell what to do.", "hard"],
  "clear.barred": ["can be pressed by people who may only look", "They fill in a form, and it can't be saved.", "hard"],
};

/** One thing one copy saw, as it came out of the frame and was checked. */
export interface Seen {
  kind: SeenKind; screen: string; theme: Theme; opener?: string;
  what: string; words: string; sel: string; reach: number; path: string; tag: string;
  px?: number; ratio?: number; ok?: string[]; other?: string; near?: string; glyph?: string; inForm?: boolean; grid?: boolean; line?: boolean; empty?: boolean;
}
export interface Report { screens: string[]; seen: Seen[]; parts: number; forms: number }

/** A problem, with every place it was seen in. */
export interface Finding {
  /** The same problem has the same key in the next test. */
  key: string;
  kind: Kind;
  severity: Severity;
  title: string;
  /** What it means for the people who use the app. */
  means: string;
  /** Where it is, in a few words. Empty when it is everywhere, or in no one place. */
  where: string;
  sizes: SizeId[];
  themes: Theme[];
  screens: string[];
  /** Parts it is true of. */
  count: number;
  /** The part to ring, for a problem that has one. */
  first?: Seen;
  /** The exact words of the check, for the person who wants them and for the model. */
  exact: string;
  /** The made-up records it needs to show (testData.ts). Absent: it shows without them. */
  fills?: MadeFill[];
  /** Met only while the person used the app, so a test may not meet it again. */
  live?: boolean;
}

export interface AppError { message: string; line: number | null; trigger?: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v * 10) / 10) : undefined);
const KINDS: ReadonlySet<string> = new Set<SeenKind>(["side", "cut", "tap", "faint", "name", "blank", "overlap"]);
/** A selector the frame may hand out: a tag, classes and an id, with a place in at most one other. Goes into a style rule. */
const SEL = /^(?:[a-z][a-z0-9-]*)?(?:[.#][A-Za-z_][\w-]*)+(?: [a-z][a-z0-9-]*)?$/;
const VAR = /^--[a-z][a-z-]{1,30}$/;

/** Checks and trims a report. It comes from the app's own page, so nothing in it is trusted. */
export function readReport(v: unknown): Report | null {
  if (!isRecord(v) || v.type !== "test-report" || !Array.isArray(v.seen)) return null;
  const seen = v.seen.slice(0, MAX_SEEN).filter(isRecord).filter((s) => KINDS.has(String(s.kind))).map((s): Seen => {
    const sel = text(s.sel, 200);
    const px = num(s.px), ratio = num(s.ratio);
    return {
      kind: s.kind as SeenKind, screen: text(s.screen, 40), theme: s.theme === "dark" ? "dark" : "light", ...(text(s.opener, 60) ? { opener: text(s.opener, 60) } : {}),
      what: text(s.what, 20) || "part", words: text(s.words, 60), sel: SEL.test(sel) ? sel : "", reach: num(s.reach) ?? 0, path: text(s.path, 600), tag: text(s.tag, 300),
      ...(px !== undefined ? { px } : {}), ...(ratio !== undefined ? { ratio } : {}),
      ...(Array.isArray(s.ok) ? { ok: s.ok.filter((x): x is string => typeof x === "string" && VAR.test(x)).slice(0, 4) } : {}),
      ...(text(s.other, 60) ? { other: text(s.other, 60) } : {}), ...(text(s.near, 40) ? { near: text(s.near, 40) } : {}), ...(text(s.glyph, 4) ? { glyph: text(s.glyph, 4) } : {}),
      ...(s.inForm === true ? { inForm: true } : {}), ...(s.grid === true ? { grid: true } : {}), ...(s.line === true ? { line: true } : {}), ...(s.empty === true ? { empty: true } : {}),
    };
  });
  return { screens: (Array.isArray(v.screens) ? v.screens : []).slice(0, 12).map((n) => text(n, 40)).filter(Boolean), seen, parts: num(v.parts) ?? 0, forms: num(v.forms) ?? 0 };
}

/** An error the app's page posted (app/runtime.ts `AppErrorMessage`), or null. */
export function readAppError(v: unknown): AppError | null {
  if (!isRecord(v) || v.type !== "app-error") return null;
  const trigger = text(v.trigger, 60);
  return { message: text(v.message, 300) || "Unknown error", line: typeof v.line === "number" && Number.isInteger(v.line) && v.line > 0 ? v.line : null, ...(trigger ? { trigger } : {}) };
}

export interface PassSeen { size: SizeId; px: number; report: Report | null; errors: AppError[]; /** It ran with these made-up records. */ fill?: MadeFill }

/** What the records of a fill are like, for the end of a line: "With long names". */
const FILL_WORD: Record<MadeFill, string> = { awkward: "awkward records", lot: "a lot in it" };
const fillWords = (fills: readonly MadeFill[], kind: Kind, said: string) => listed(fills.map((f) => (f === "awkward" && (kind === "side" || kind === "cut" || kind === "overlap") ? (/\d/.test(said) && !/\p{L}{4}/u.test(said) ? "very large numbers" : "long names") : FILL_WORD[f])));
const withFills = (where: string, fills: readonly MadeFill[], kind: Kind, said = "") => (fills.length ? `${where ? `${where}, with` : "With"} ${fillWords(fills, kind, said)}` : where);
/** The fills something was seen with, or none when it was also seen without. */
const onlyWith = (all: readonly (MadeFill | undefined)[]): MadeFill[] => (all.some((f) => !f) ? [] : (["awkward", "lot"] as const).filter((f) => all.includes(f)));

const q = (s: string) => `“${s.length > 34 ? `${s.slice(0, 33).trimEnd()}…` : s}”`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The part as a person would name it: the table, the button “Save”. */
const named = (s: Seen) => (s.words && !["table", "list", "form", "menu", "part"].includes(s.what) ? `the ${s.what} ${q(s.words)}` : `the ${s.what}`);
const many = (n: number, one: string) => `${n} ${/[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : `${one}s`}`;
const listed = (all: readonly string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);

/** Under this, words can hardly be told from what is behind them. */
const GONE = 1.6;
const FAINT = 3;
/** Kinds that depend on how wide the app is, so their sizes are worth saying. */
const BY_SIZE: ReadonlySet<Kind> = new Set<Kind>(["side", "cut", "tap", "overlap"]);

function words(kind: Kind, s: Seen, n: number, themes: readonly Theme[]): { title: string; means: string; severity: Severity } {
  switch (kind) {
    case "side": return { title: `${s.what === "part" && s.words ? q(s.words) : cap(named(s))} runs off the side`, means: "People can't see all of it without dragging the page sideways.", severity: "hard" };
    case "cut": return { title: n > 1 ? `Words are cut off in ${n} places` : `${q(s.words)} is cut off`, means: "Part of the words is hidden, with nothing to show that there is more.", severity: "hard" };
    case "tap": return { title: n > 1 ? `${many(n, s.what)} are too small to tap` : `${cap(named(s))} is too small to tap`, means: "A finger misses it, or presses what is beside it.", severity: "hard" };
    case "vanish": return {
      title: `${n > 1 ? `${q(s.words)} and ${n - 1} more` : q(s.words)} can't be seen${themes.length === 1 ? ` in ${themes[0]}` : ""}`,
      means: `The words have almost the same colour as what is behind them${themes.length === 1 ? ` when Mini is ${themes[0]}` : ""}.`, severity: "broken",
    };
    case "faint": return {
      title: `${n > 1 ? `${q(s.words)} and ${n - 1} more are` : `${q(s.words)} is`} ${(s.ratio ?? 9) < FAINT ? "hard to read" : "a little faint"}`,
      means: "The words are too close in colour to what is behind them. In bright light, or with weaker eyes, people miss them.", severity: (s.ratio ?? 9) < FAINT ? "hard" : "minor",
    };
    case "name": return s.what === "button" || s.what === "link"
      ? { title: n > 1 ? `${many(n, s.what)} have no name` : `A ${s.what} has no name`, means: `Someone who listens to the screen hears only “${s.what}”, and not what it does.`, severity: "hard" }
      : { title: n > 1 ? `${many(n, s.what)} have no name` : `A ${s.what} has no name`, means: "Someone who listens to the screen can't tell what to put in it.", severity: "hard" };
    case "blank": return s.empty
      ? { title: `${s.screen ? q(s.screen) : "The app"} is blank until something is added`, means: "People who open it for the first time see nothing, and may think that it is broken.", severity: "minor" }
      : { title: `${s.screen ? q(s.screen) : "The app"} shows nothing`, means: "The screen opens, and there is nothing on it.", severity: "broken" };
    case "overlap": return { title: `${q(s.words)} stands on top of ${q(s.other ?? "")}`, means: "Neither of them can be read well.", severity: "hard" };
    default: return { title: s.words, means: "", severity: "hard" };
  }
}

const SIZE_WORD: Record<Exclude<SizeId, "own">, string> = { phone: "a phone", tablet: "a tablet", wide: "a wide screen" };
function whereWords(kind: Kind, sizes: readonly SizeId[], themes: readonly Theme[], screens: readonly string[], opener: string | undefined, all: number, ownPx: number, tested: number): string {
  const bits: string[] = [];
  if (screens.length && kind !== "blank" && screens.length < all) bits.push(`On ${listed(screens.slice(0, 3))}${screens.length > 3 ? ` and ${screens.length - 3} more` : ""}`);
  if (opener) bits.push(`${bits.length ? "after" : "After"} ${q(opener)}`);
  if (BY_SIZE.has(kind) && sizes.length < tested) bits.push(`${bits.length ? "on" : "On"} ${listed(sizes.map((s) => (s === "own" ? `a window ${ownPx} px wide` : SIZE_WORD[s])))}`);
  if (themes.length === 1 && kind === "faint") bits.push(`${bits.length ? "in" : "In"} ${themes[0]}`);
  return bits.join(", ");
}

/** The problems in what the copies saw, one line for each, the worst first. */
export function findingsOf(passes: readonly PassSeen[]): Finding[] {
  const screensAll = new Set(passes.flatMap((p) => p.report?.screens ?? []));
  const ownPx = passes.find((p) => p.size === "own")?.px ?? 0;
  const tested = new Set(passes.map((p) => p.size)).size;
  const groups = new Map<string, { kind: Kind; all: { s: Seen; size: SizeId; fill?: MadeFill }[] }>();
  for (const p of passes) {
    for (const s of p.report?.seen ?? []) {
      const kind: Kind = s.kind === "faint" && (s.ratio ?? 9) < GONE ? "vanish" : s.kind;
      // A screen that is blank with things in it is told once, as the worse of the two.
      const own = kind === "blank" ? s.screen : s.sel || `${s.path}`;
      const key = `${kind}|${own}`;
      const g = groups.get(key) ?? { kind, all: [] };
      g.all.push({ s, size: p.size, ...(p.fill ? { fill: p.fill } : {}) });
      groups.set(key, g);
    }
  }
  const out: Finding[] = [];
  for (const [key, { kind, all: every }] of groups) {
    // Seen without them too, the made-up records say nothing new about it.
    const plain = every.filter((x) => !x.fill), all = plain.length ? plain : every, fills = onlyWith(every.map((x) => x.fill));
    const worst = [...all].sort((a, b) => (kind === "side" ? (b.s.px ?? 0) - (a.s.px ?? 0) : kind === "blank" ? Number(a.s.empty ?? false) - Number(b.s.empty ?? false) : (a.s.ratio ?? 0) - (b.s.ratio ?? 0)))[0]?.s;
    if (!worst) continue;
    const themes = [...new Set(all.map((x) => x.s.theme))];
    const sizes = SIZES.map((s) => s.id as SizeId).concat("own").filter((id) => all.some((x) => x.size === id));
    const screens = [...new Set(all.map((x) => x.s.screen).filter(Boolean))];
    // As many as one copy saw at once in one theme: the same button at three sizes is one button.
    const per = new Map<string, Set<string>>();
    for (const { s, size } of all) { const k = `${size}|${s.theme}`; per.set(k, (per.get(k) ?? new Set()).add(`${s.screen}|${s.opener ?? ""}|${s.path}`)); }
    const count = Math.max(...[...per.values()].map((x) => x.size));
    const said = words(kind, worst, count, themes);
    const opener = all.every((x) => x.s.opener === worst.opener) ? worst.opener : undefined;
    out.push({
      key, kind, ...said, sizes, themes, screens, count, first: worst,
      where: withFills(whereWords(kind, sizes, themes, screens, opener, screensAll.size, ownPx, tested), fills, kind, worst.words), ...(fills.length ? { fills } : {}),
      exact: [
        kind === "side" ? `${worst.px ?? 0} px past the right edge.` : kind === "tap" ? `${worst.px ?? 0} px at its smallest side; ${MIN_TAP} px or more is easy to tap.` : worst.ratio !== undefined ? `Contrast ${worst.ratio} to 1; 4.5 to 1 is easy to read, or 3 to 1 for large words.` : "",
        worst.tag,
      ].filter(Boolean).join("\n"),
    });
  }
  // Errors a copy ran into as its screens were opened.
  const met = passes.flatMap((p) => p.errors.map((e) => ({ key: errorKey(e), fill: p.fill })));
  return out.concat(errorFindings(passes.flatMap((p) => p.errors), false).map((f) => {
    const fills = onlyWith(met.filter((m) => m.key === f.key).map((m) => m.fill));
    return fills.length ? { ...f, fills, where: withFills("", fills, "error") } : f;
  }));
}

const plainError = (m: string) => m.replace(/^Uncaught (?:\(in promise\) )?/, "").replace(/\.$/, "");
const errorKey = (e: AppError) => `error|${plainError(e.message)}`;
export function errorFindings(errors: readonly AppError[], live: boolean): Finding[] {
  const out = new Map<string, Finding>();
  for (const e of errors) {
    const key = errorKey(e);
    if (out.has(key)) continue;
    const after = e.trigger ? ` when ${q(e.trigger)} is pressed` : "";
    out.set(key, {
      key, kind: "error", severity: "broken", title: `The app runs into an error${after}`,
      means: e.trigger ? "What the button should do may stop half way, and nothing says so." : "A part of the app may stay empty or stop answering.",
      where: live ? "While you tried it" : "", sizes: [], themes: [], screens: [], count: 1, exact: `${plainError(e.message)}.${e.line ? ` Line ${e.line}.` : ""}`, ...(live ? { live: true } : {}),
    });
  }
  return [...out.values()];
}

/** What the smoke run and the checks know, for this list. The looks they measure are the copies' part, so those are left out. */
export function problemFindings(problems: readonly SmokeProblem[]): Finding[] {
  const base = { sizes: [], themes: [], screens: [], count: 1, where: "" };
  return problems.flatMap((p): Finding[] => {
    const exact = `${p.message}${p.line ? ` Line ${p.line}.` : ""}`;
    if (p.code === "js.error") {
      const e = /^The app hit an error: (.*)$/.exec(p.message);
      return e ? errorFindings([{ message: e[1] ?? "", line: p.line ?? null, ...(p.after ? { trigger: p.after } : {}) }], false)
        : [{ ...base, key: `check|${p.message}`, kind: "check", severity: "hard", title: "The app says nothing when something can't be reached", means: "People press a button and wait, with no word of what went wrong.", exact }];
    }
    if (p.code === "js.syntax") return [{ ...base, key: "start", kind: "start", severity: "broken", title: "A mistake in its code stops the app", means: "Nothing on it answers.", exact }];
    if (p.code === "app.timeout") return [{ ...base, key: "start", kind: "start", severity: "broken", title: "The app takes too long to start", means: "People see an empty window and close it.", exact }];
    if (p.code === "layout.plot" || p.code === "layout.nomarks") return [{ ...base, key: `chart|${p.message}`, kind: "chart", severity: "hard", title: p.code === "layout.plot" ? "Some words of a chart fall outside it" : "A chart shows no bars, lines or dots", means: "The chart can't be read as it is.", exact }];
    if (p.code === "try.failed") return [{ ...base, key: "example", kind: "example", severity: "hard", title: "An example did not come out as planned", means: "The app was tried with an everyday example, and the answer was another one than its plan says.", exact }];
    const ease = EASE[p.code];
    if (ease) {
      const [says, means, severity] = ease, part = /^[^"]*"([^"]+)"/.exec(p.message)?.[1];
      return [{ ...base, key: `${p.code}|${part ?? p.message}`, kind: "check", severity, title: /^(?:A|The) /.test(says) ? says : !part ? `A part ${says}` : `“${part}” ${says}`, means, exact }];
    }
    if (isTestCode(p.code)) return [{ ...base, key: p.code, kind: "job", severity: "broken", title: testFailWords(p.code), means: "This is one of the things the app is for, and it does not come out right.", exact }];
    if (p.severity === "warn" || p.code.startsWith("layout.") || p.code.startsWith("try.") || p.code.startsWith("data.")) return [];
    return [{ ...base, key: `check|${p.code}|${p.message}`, kind: "check", severity: "broken", title: problemWords(p).replace(/\.$/, ""), means: "This part does not work for the people who use the app.", exact }];
  });
}

const RANK: Record<Severity, number> = { broken: 0, hard: 1, minor: 2 };
/** One list of all of them: each problem once, the worst first. */
export function together(...lists: readonly (readonly Finding[])[]): Finding[] {
  const out = new Map<string, Finding>();
  for (const f of lists.flat()) if (!out.has(f.key)) out.set(f.key, f);
  return [...out.values()].sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.count - a.count);
}

/** What counts as wrong, for the number on the button and the headline. */
export const toFix = (all: readonly Finding[]): number => all.filter((f) => f.severity !== "minor").length;

export function headline(all: readonly Finding[]): string {
  const n = toFix(all), small = all.length - n;
  if (!all.length) return "Everything looks right";
  if (!n) return small === 1 ? "One small thing to look at" : `${small} small things to look at`;
  return n === 1 ? "1 thing to fix" : `${n} things to fix`;
}

/** Whether a problem is still there in a later test. A change may have drawn the part anew, so its words and place count as well. */
export function stillThere(f: Finding, now: readonly Finding[]): boolean {
  return now.some((x) => x.key === f.key || (x.kind === f.kind && Boolean(f.first?.words) && x.first?.words === f.first?.words && x.first?.screen === f.first?.screen));
}

/** Problems in `now` that `before` did not have: what a change broke. The small ones do not count. */
export const brought = (before: readonly Finding[], now: readonly Finding[]): Finding[] => now.filter((x) => x.severity !== "minor" && !stillThere(x, before));
