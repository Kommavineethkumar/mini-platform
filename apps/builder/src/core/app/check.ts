// Checks for the html app engine (build plan §1.6). They run on the sanitised html, before the smoke
// run. Errors start a repair turn; warnings never do. Every check is regex-level: it is a quality
// signal that catches what small models commonly get wrong, not a security boundary (the CSP and
// the sandbox are). Pure: no DOM, no Preact. The only import is the symbols an app's icon can have.
import { readAgentSetup } from "./agentSetup";
import { isGlyph } from "../appIcon";
import type { AppHeader } from "./format";
import { MAX_SOURCE_BYTES } from "./history";
import { pagelessScripts, readJobs } from "./jobs";
import { readSamples } from "./samples";
import { readTools, toolUseProblems } from "./tools";
import { fetchProblems } from "./reach";
import { tableProblems, tablesOf } from "./records";
import { sharedDataProblems } from "./sharedData";
import { recordKindProblems } from "./sharedRecords";
import { BRIDGE_ATTR, scriptType } from "./sanitize";

export type CheckCode =
  | "html.no-script"
  | "html.navigate"
  | "html.network"
  | "html.fetch-url"
  | "html.mini-call"
  | "app.job"
  | "app.tool"
  | "app.sample"
  | "app.setup"
  | "app.tables"
  | "app.shared"
  | "app.records"
  | "html.inline-handler"
  | "html.storage"
  | "html.size"
  | "styles.color"
  | "app.icon"
  | "js.syntax"
  | "js.dialog"
  | "html.emoji"
  | "html.placeholder";

/** Structurally a `RepairProblem` (prompt.ts), so errors go straight into a repair turn. */
export interface Problem {
  code: CheckCode;
  severity: "error" | "warn";
  /** 1-based line in the html the check ran on. */
  line?: number;
  message: string;
}

/** A complete app with several views comes to 45 to 60 KB. */
const SIZE_WARN_BYTES = 64 * 1024;
/** A ready-made app for a team also carries the script they all share (src/core/ready/together.txt), which nobody has to change. */
const TEAM_WARN_BYTES = 80 * 1024;
/** A page goes without the pieces it never uses, so either of these says it is there. */
const TEAM_SCRIPT = /function (?:drawWhose|redrawAll)\(/;
/** One written from a spec carries the script and look of its kind (src/core/ready/app.txt, look.txt), some 36 KB nobody has to change. */
const LIST_WARN_BYTES = 58 * 1024;
const LIST_SCRIPT = "const DRAW = { list: drawList";
/** More than this many problems of one code only repeats the point and costs repair tokens. */
const MAX_PER_CODE = 5;

const MESSAGES = {
  miniCall: 'Call Mini plainly, so Mini can see what the app uses: if (typeof mini !== "undefined" && mini.fetch) { await mini.fetch("https://…") }. Do not write mini?.fetch, mini["fetch"] or keep mini.fetch in a variable; the same goes for mini.ask, mini.use, mini.watch, mini.shared, mini.records, mini.table, mini.inbox and mini.open.',
  noScript: "The app has no script, so nothing on it can respond.",
  navigate: 'The app tries to open another page or website. Mini apps stay on one screen. To open a website in the person\'s browser, call mini.open("https://…") from a button press, with no href and no window.open.',
  network: 'The app uses fetch, XMLHttpRequest or a socket, which Mini blocks. To get data from a website use await mini.fetch("https://…") instead, with the address written inside the call. Otherwise keep everything in the page.',
  inlineHandler: "The page uses onclick-style attributes, which Mini blocks. Attach handlers in the script with addEventListener.",
  storage: "The app reaches past localStorage to the browser's own storage. Use localStorage on its own; Mini saves it for the app.",
  color: "A colour is set outside the colour variables, so it may not match light and dark mode. Use a variable like var(--accent).",
  icon: "The icon the app asked for is not one of Mini's, so it shows the app's initials.",
  dialog: 'The app uses alert(), confirm() or prompt(). Use a .toast or a <dialog class="dialog"> in the page instead.',
} as const;

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const STYLE_RE = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const BRIDGE_STYLE_RE = new RegExp(`\\b${BRIDGE_ATTR}\\b`, "i");
const JS_TYPE_RE = /^(?:text\/javascript|application\/javascript|module|text\/ecmascript|application\/ecmascript)$/i;

/** `http(s)://` or `//host` inside src= / href= / url( / @import, in markup, styles or script. */
const REMOTE_URL_RES: readonly RegExp[] = [
  /\b(?:src|href)\s*=\s*(?:["'`]\s*(?:https?:)?\/\/|https?:\/\/)/gi,
  /\burl\(\s*["']?\s*(?:https?:)?\/\//gi,
  /@import\s+(?:url\(\s*)?["']?\s*(?:https?:)?\/\//gi,
];

/**
 * Uses of `mini` that the capability derivation cannot read (permissions.ts, reach.ts, crossApp.ts match `mini.name(`):
 * optional calls, bracket access and a method kept in a variable. They would ship a feature that never works, so each is
 * a problem the model is asked to rewrite as a plain call.
 */
const SCRIPT_MINI_RES: readonly RegExp[] = [
  /(?<![\w$.])mini\s*\?\.\s*(?:fetch|ask|use|change|notify|inbox|table|open|send|show|watch|web|webRead|webCall|shared)\b/g,
  /(?<![\w$.])mini\s*\.\s*(?:fetch|ask|use|change|watch|web|webRead|webCall|show|inbox|table|shared)\s*\?\.\s*\(/g,
  /(?<![\w$.])mini\s*(?:\?\.)?\s*\[/g,
  /[=:(,]\s*mini\s*\.\s*(?:fetch|ask|use|change|watch|web|webRead|webCall|show|shared)\s*(?=[;,)\n}]|\.bind\b)/g,
];

const SCRIPT_NAVIGATE_RES: readonly RegExp[] = [
  /\bwindow\.open\s*\(/g,
  /\b(?:window|self|globalThis|top|parent|frames)\s*(?:\?\.)?\s*\[\s*["'`]open["'`]\s*\]/g,
  /\b(?:self|globalThis|top|parent|frames)\s*\.\s*open\s*\(/g,
  /(?<![\w$.])(?<!(?:let|const|var)\s+)(?:(?:window|document|self|top|parent)\.)?location(?:\.href)?\s*=(?![=>])/g,
  /\blocation\.(?:assign|replace)\s*\(/g,
];

const SCRIPT_NETWORK_RES: readonly RegExp[] = [
  /(?<![\w$.])(?:(?:window|self|globalThis)\.)?fetch\s*\(/g,
  /\bXMLHttpRequest\b/g,
  /\bWebSocket\b/g,
  /\bEventSource\b/g,
  /\bsendBeacon\b/g,
];

/** A bare `localStorage` is fine: the shim parameter shadows it. Reaching through a global is not. */
const SCRIPT_STORAGE_RES: readonly RegExp[] = [
  /\b(?:window|self|globalThis|top|parent)\.(?:localStorage|sessionStorage)\b/g,
  /\bindexedDB\b/g,
];

// Polish findings (warnings): browser dialogs, emoji and placeholder text make an app look unfinished.
const DIALOG_RE = /(?<![\w$.])(?:window\.)?(alert|confirm|prompt)\s*\(/g;
const OWN_DIALOG_RE = /\bfunction\s+(?:alert|confirm|prompt)\s*\(|\b(?:const|let|var)\s+(?:alert|confirm|prompt)\s*=/;
const EMOJI_RE = /(?![\u00a9\u00ae\u2122])\p{Extended_Pictographic}/gu;
const PLACEHOLDER_RE = /lorem ipsum|john doe|jane doe|\bItem [0-9]\b|sample text|your text here/gi;
/** String literals in a script: single, double and template quotes. */
const STRING_RE = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

const TAG_RE = /<([a-zA-Z][^\s>/]*)([^>]*)>/g;
const HANDLER_ATTR_RE = /(?:^|[\s"'/])on[a-z]+\s*=/i;
const ACTION_ATTR_RE = /(?:^|[\s"'/])action\s*=/i;
const FORMACTION_ATTR_RE = /(?:^|[\s"'/])formaction\s*=/i;
const STYLE_ATTR_RE = /(?:^|[\s"'/])style\s*=\s*(["'])([\s\S]*?)\1/i;

const DECLARATION_RE = /[{;]\s*([-\w]+)\s*:([^;{}]*)/g;
const HEX_RE = /#[0-9a-f]{3,8}\b/gi;
const RGB_RE = /\brgba?\(/gi;
const WHITE_HEX = new Set(["#fff", "#ffffff"]); // style-ok: values the checker matches, not styling
const SHADOW_PROPS = new Set(["box-shadow", "text-shadow"]);

export function checkApp(html: string, header: Pick<AppHeader, "icon">, fixes: readonly string[] = [], limit = MAX_SOURCE_BYTES): Problem[] {
  const found = new Found(html);
  const scripts = scriptBodies(html);
  const markup = maskedMarkup(html);

  if (scripts.length === 0) found.add("html.no-script", "error", undefined, MESSAGES.noScript);

  for (const re of REMOTE_URL_RES) found.each(html, 0, re, "html.navigate", "error", MESSAGES.navigate);
  for (const tag of markup.matchAll(TAG_RE)) {
    const name = tag[1].toLowerCase();
    const attrs = tag[2];
    const at = tag.index;
    if ((name === "form" && ACTION_ATTR_RE.test(attrs)) || FORMACTION_ATTR_RE.test(attrs)) {
      found.add("html.navigate", "error", at, MESSAGES.navigate);
    }
    if (HANDLER_ATTR_RE.test(attrs)) found.add("html.inline-handler", "error", at, MESSAGES.inlineHandler);
    const style = STYLE_ATTR_RE.exec(attrs);
    if (style) {
      // The value ends just before the closing quote; `- 1` again for the `;` colorProblems is given.
      const valueAt = at + 1 + tag[1].length + style.index + style[0].length - 1 - style[2].length;
      colorProblems(found, `;${style[2]}`, valueAt - 1);
    }
  }

  // Scheduled jobs: what each block says about itself, then the same rules as the page's script for its code.
  for (const p of readJobs(html).problems) found.add("app.job", "error", p.at, p.message);
  for (const p of readSamples(html).problems) found.add("app.sample", "error", p.at, p.message);
  for (const p of readAgentSetup(html).problems) found.add("app.setup", "error", p.at, p.message);
  for (const p of readTools(html).problems) found.add("app.tool", "error", p.at, p.message);
  for (const { body, at } of [...scripts, ...pagelessScripts(html)]) {
    for (const re of SCRIPT_NAVIGATE_RES) found.each(body, at, re, "html.navigate", "error", MESSAGES.navigate);
    for (const re of SCRIPT_MINI_RES) found.each(body, at, re, "html.mini-call", "error", MESSAGES.miniCall);
    for (const re of SCRIPT_NETWORK_RES) found.each(body, at, re, "html.network", "error", MESSAGES.network);
    for (const re of SCRIPT_STORAGE_RES) found.each(body, at, re, "html.storage", "error", MESSAGES.storage);
    // The internet only through mini.fetch, and only to a site the code names in plain text (reach.ts).
    for (const p of fetchProblems(body)) found.add("html.fetch-url", "error", p.at === undefined ? undefined : at + p.at, p.message);
    const code = blankScriptComments(body);
    // A script that defines its own alert/confirm/prompt is using an in-page dialog, which is what the warning asks for.
    if (!OWN_DIALOG_RE.test(code)) found.each(code, at, DIALOG_RE, "js.dialog", "warn", MESSAGES.dialog);
    for (const m of code.matchAll(EMOJI_RE)) found.add("html.emoji", "warn", at + m.index, emojiMessage(m[0]));
    for (const literal of code.matchAll(STRING_RE)) {
      for (const m of literal[0].matchAll(PLACEHOLDER_RE)) found.add("html.placeholder", "warn", at + literal.index + m.index, placeholderMessage(m[0]));
    }
  }

  for (const message of tableProblems(html, [...scripts, ...pagelessScripts(html)].map((s) => s.body).join("\n")).slice(0, MAX_PER_CODE)) {
    found.problems.push({ code: "app.tables", severity: "error", message });
  }

  for (const problem of sharedDataProblems(html, tablesOf(html)).slice(0, MAX_PER_CODE)) {
    found.problems.push({ code: "app.shared", severity: "error", message: problem.message });
  }
  for (const problem of recordKindProblems(html)) found.problems.push({ code: "app.records", severity: "error", message: problem.message });

  const toolUses = readTools(html).problems.length === 0 ? toolUseProblems(html, scripts.map((s) => s.body).join("\n")) : [];
  for (const message of toolUses.slice(0, MAX_PER_CODE)) found.problems.push({ code: "app.tool", severity: "error", message });

  // Markup text only: tags keep their attributes (placeholder= and title= are seen), script and style bodies are blank.
  for (const m of markup.matchAll(EMOJI_RE)) found.add("html.emoji", "warn", m.index, emojiMessage(m[0]));
  for (const m of markup.matchAll(PLACEHOLDER_RE)) found.add("html.placeholder", "warn", m.index, placeholderMessage(m[0]));

  for (const style of html.matchAll(STYLE_RE)) {
    if (BRIDGE_STYLE_RE.test(style[1])) continue;
    const bodyAt = style.index + style[0].indexOf(">") + 1;
    colorProblems(found, `;${blankComments(style[2])}`, bodyAt - 1);
  }

  const bytes = new TextEncoder().encode(html).length;
  const kb = Math.round(bytes / 1024), most = TEAM_SCRIPT.test(html) ? TEAM_WARN_BYTES : html.includes(LIST_SCRIPT) ? LIST_WARN_BYTES : SIZE_WARN_BYTES;
  if (bytes > limit) {
    found.add("html.size", "error", undefined, `The app is too large (${kb} KB). Keep it under ${limit / 1024} KB.`);
  } else if (bytes > most) {
    found.add("html.size", "warn", undefined, `The app is large (${kb} KB), so changes will be slower. Keep it under ${most / 1024} KB.`);
  }

  if (!isGlyph(header.icon) || fixes.some(isIconFix)) found.add("app.icon", "warn", undefined, MESSAGES.icon);

  return found.problems;
}

function emojiMessage(char: string): string {
  return `Emoji found ("${char}"). Use an inline SVG icon or words.`;
}

function placeholderMessage(match: string): string {
  return `Placeholder text found ("${match}"). Use real, specific content.`;
}

/** The `js.syntax` problem for a parse failure the smoke frame reports (§1.10); `line` is in the script. */
export function syntaxProblem(detail: string, line?: number): Problem {
  const reason = detail.trim().replace(/\.$/, "");
  return {
    code: "js.syntax",
    severity: "error",
    ...(line === undefined ? {} : { line }),
    message: `The script has a mistake and cannot run${reason ? `: ${reason}` : ""}.`,
  };
}

/** Collects problems, one per code and line, at most `MAX_PER_CODE` per code. */
class Found {
  readonly problems: Problem[] = [];
  private readonly seen = new Set<string>();
  private readonly perCode = new Map<CheckCode, number>();

  constructor(private readonly html: string) {}

  add(code: CheckCode, severity: Problem["severity"], at: number | undefined, message: string): void {
    const line = at === undefined ? undefined : lineAt(this.html, at);
    const key = `${code}:${line ?? ""}`;
    const count = this.perCode.get(code) ?? 0;
    if (this.seen.has(key) || count >= MAX_PER_CODE) return;
    this.seen.add(key);
    this.perCode.set(code, count + 1);
    this.problems.push({ code, severity, ...(line === undefined ? {} : { line }), message });
  }

  each(text: string, offset: number, re: RegExp, code: CheckCode, severity: Problem["severity"], message: string): void {
    for (const match of text.matchAll(re)) this.add(code, severity, offset + match.index, message);
  }
}

/** Hex and rgb colors outside custom-property definitions. `css` starts with `;` so the first declaration matches. */
function colorProblems(found: Found, css: string, offset: number): void {
  for (const decl of css.matchAll(DECLARATION_RE)) {
    const prop = decl[1].toLowerCase();
    if (prop.startsWith("--")) continue;
    const valueAt = offset + decl.index + decl[0].length - decl[2].length;
    for (const hex of decl[2].matchAll(HEX_RE)) {
      if (!WHITE_HEX.has(hex[0].toLowerCase())) found.add("styles.color", "warn", valueAt + hex.index, MESSAGES.color);
    }
    for (const rgb of decl[2].matchAll(RGB_RE)) {
      // style-ok: matches shadow rgba() in app CSS, not styling
      if (SHADOW_PROPS.has(prop) && rgb[0].toLowerCase() === "rgba(") continue;
      found.add("styles.color", "warn", valueAt + rgb.index, MESSAGES.color);
    }
  }
}

function scriptBodies(html: string): { body: string; at: number }[] {
  const bodies: { body: string; at: number }[] = [];
  for (const match of html.matchAll(SCRIPT_RE)) {
    const type = scriptType(match[1]);
    if (type && !JS_TYPE_RE.test(type)) continue;
    bodies.push({ body: match[2], at: match.index + match[0].indexOf(">") + 1 });
  }
  return bodies;
}

/** The html with script and style bodies and comments blanked, same length and same line breaks. */
function maskedMarkup(html: string): string {
  const blankBody = (whole: string, _attrs: string, body: string) => {
    const open = whole.indexOf(">") + 1;
    return whole.slice(0, open) + blank(body) + whole.slice(open + body.length);
  };
  return html.replace(SCRIPT_RE, blankBody).replace(STYLE_RE, blankBody).replace(COMMENT_RE, blank);
}

function blankComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, blank);
}

/** A script with its comments blanked (same length and line breaks); string and template text is kept. */
function blankScriptComments(code: string): string {
  let out = "";
  let quote = "";
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < code.length) out += code[++i];
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === "/" && (code[i + 1] === "/" || code[i + 1] === "*")) {
      const end = code[i + 1] === "/" ? code.indexOf("\n", i) : code.indexOf("*/", i + 2) + 2;
      const stop = end <= 1 || end === -1 ? code.length : end;
      out += blank(code.slice(i, stop));
      i = stop - 1;
      continue;
    }
    out += c;
  }
  return out;
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

function isIconFix(fix: string): boolean {
  return /^Icon ".*" is not one of Mini's icons/.test(fix);
}

function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}
