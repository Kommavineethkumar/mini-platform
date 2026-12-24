// "Read a log file" (Labs, `labsLogView`): what one line of a log says: when, how bad, who wrote it, and the words. No imports.
//
// Times are kept as the file writes them ("wall" seconds, as if the clock on the wall were UTC): what the view shows is then what
// the line says, whatever zone the server is in. Only a number of seconds since 1970, which nobody reads, is turned into this
// computer's own time.

/** 0 says nothing of itself. Trace counts as debug, notice as info, fatal and critical as error. */
export type Level = 0 | 1 | 2 | 3 | 4;
export const OTHER = 0, DEBUG = 1, INFO = 2, WARNING = 3, ERROR = 4;

export interface Said {
  /** Seconds, or -1 when the line has no time. With `lacks`, seconds of a day or of a year that is still to be found. */
  time: number;
  /** What the time leaves out: the day ("14:02:11"), or the year ("Dec 24 14:02:11"). */
  lacks: "" | "day" | "year";
  level: Level;
  /** Where the time is written in the line, to leave it out of the words. Both 0 when it has a place in the message. */
  timeText: string;
  /** The part of the program that wrote it, and the thread, when the line says so clearly. */
  logger: string;
  thread: string;
  message: string;
  /** Lines the message carries inside it: a JSON line's stack trace. */
  inside: string[];
  /** An answer to a web request: its status, method and path. */
  request?: { status: number; method: string; path: string };
  /** `java.util.logging`: the level and the words are on the next line. */
  goesOn?: true;
}

const MONTHS = "janfebmaraprmayjunjulaugsepoctnovdec";
const month = (name: string): number => { const i = MONTHS.indexOf(name.slice(0, 3).toLowerCase()); return i >= 0 && i % 3 === 0 ? i / 3 : -1; };
const MON = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*";
const CLOCK = String.raw`(\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?`;
const ZONE = String.raw`(?:\s?(?:Z|UTC|GMT|[+-]\d\d:?\d\d)(?![\w:]))?`;
const WORDS = "EMERGENCY|EMERG|ALERT|CRITICAL|CRIT|FATAL|PANIC|SEVERE|ERROR|ERR|WARNING|WARN|NOTICE|INFORMATION|INFO|CONFIG|DEBUG|FINEST|FINER|FINE|TRACE|VERBOSE";
/** What may stand in front of a time: a syslog priority, a level, a bracket. */
const BEFORE = String.raw`^(?:<\d{1,3}>\d{0,2} ?)?(?:\[?(${WORDS})\s*\]?[\s:|-]+)?[[(]?`;

const ISO = new RegExp(String.raw`${BEFORE}(\d{4})[-/.](\d\d)[-/.](\d\d)[T _]${CLOCK}${ZONE}[\])]?`, "i");
const DAY_FIRST = new RegExp(String.raw`${BEFORE}(\d{1,2})[-/ ]${MON}[-/ ](\d{4})[ :T]${CLOCK}${ZONE}[\])]?`, "i");
const DOTTED = new RegExp(String.raw`${BEFORE}(\d\d)\.(\d\d)\.(\d{4})[ T]${CLOCK}[\])]?`, "i");
const SYSLOG = new RegExp(String.raw`^(?:<\d{1,3}>)?${MON} {1,2}(\d{1,2}) ${CLOCK} `);
const APACHE = new RegExp(String.raw`^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ${MON} {1,2}(\d{1,2}) ${CLOCK} (\d{4})\]`);
const JUL = new RegExp(String.raw`^${MON} (\d{1,2}), (\d{4}),? (\d{1,2}):(\d\d):(\d\d)[ \u202f](AM|PM) (.*)$`);
const ACCESS = new RegExp(String.raw`^(\S+) (\S+) (.{1,80}?) \[(\d\d)/${MON}/(\d{4}):(\d\d):(\d\d):(\d\d)[^\]]*\] "([A-Z]{3,10}) (\S+)[^"]*" (\d{3}) ?(.*)$`);
const GLOG = /^([IWEF])(\d\d)(\d\d) (\d\d):(\d\d):(\d\d)\.(\d+)\s+(\d+) ([\w./-]+:\d+)\] ?(.*)$/;
const LOGCAT = /^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d+)\s+(\d+)\s+(\d+) ([VDIWEF]) ([^:]{1,80}?)\s*: ?(.*)$/;
const EPOCH = /^\[?(\d{10})(?:[.,](\d{1,9})|(\d{3}))?\]?(?=[\s|,:])/;
const CLOCK_ONLY = new RegExp(String.raw`${BEFORE}${CLOCK}[\])]?(?=[\s|\]])`, "i");
const LOGFMT = /^(?:[\w.]{1,30}=(?:"(?:[^"\\]|\\.)*"|\S*) ?){2,}/;
const LEVEL_FIRST = new RegExp(String.raw`^\s{0,2}(?:\[(${WORDS})\s*\]|(${WORDS.toLowerCase()}|${WORDS})(?=\s*[:|\]]|\s+-\s)|npm (ERR!|WARN|error|warn))[\s:|-]*`, "i");

const LETTERS: Record<string, Level> = { E: ERROR, F: ERROR, W: WARNING, I: INFO, D: DEBUG, V: DEBUG, T: DEBUG };
export function levelOf(word: string): Level {
  const w = word.toUpperCase();
  if (w.length === 1) return LETTERS[w] ?? OTHER;
  if (/^(?:EMERG|ALERT|CRIT|FATAL|PANIC|SEVERE|ERR|DPANIC)/.test(w)) return ERROR;
  if (w.startsWith("WARN")) return WARNING;
  if (/^(?:INFO|NOTICE|CONFIG)/.test(w)) return INFO;
  return /^(?:DEBUG|FINE|TRACE|VERBOSE|SILLY)/.test(w) ? DEBUG : OTHER;
}
/** pino and bunyan write 10 to 60, syslog's own scale is 0 to 7. */
const levelOfNumber = (n: number): Level => (n >= 50 ? ERROR : n >= 40 ? WARNING : n >= 30 ? INFO : n >= 10 ? DEBUG : n <= 3 ? ERROR : n === 4 ? WARNING : n <= 6 ? INFO : DEBUG);

const DAY = 86400;
const wall = (y: number, m: number, d: number, h: number, min: number, s: number): number => {
  if (m < 0 || m > 11 || d < 1 || d > 31 || h > 24 || min > 59 || s > 60 || y < 1971 || y > 2099) return -1;
  return Date.UTC(y, m, d, h, min, s) / 1000;
};
const clock = (h: string, m: string, s: string): number => (Number(h) < 24 && Number(m) < 60 && Number(s) < 61 ? Number(h) * 3600 + Number(m) * 60 + Number(s) : -1);
/** The day and time in a year that is not known, as seconds of a leap year, so that 29 February has a place. */
const inYear = (m: number, d: string, h: string, min: string, s: string): number => { const at = wall(2000, m, Number(d), Number(h), Number(min), Number(s)); return at < 0 ? -1 : at - YEAR_2000; };
const YEAR_2000 = Date.UTC(2000, 0, 1) / 1000;
/** Seconds since 1970, shown on this computer's clock. */
export const localWall = (ms: number): number => { const d = new Date(ms); return Math.floor(ms / 1000) - d.getTimezoneOffset() * 60; };

/** The year or the day a time leaves out, going by one that is near it. `newer`: `near` was written after it. */
export function resolveTime(time: number, lacks: Said["lacks"], near: number, newer: boolean): number {
  if (!lacks || time < 0) return time;
  if (lacks === "day") {
    const at = Math.floor(near / DAY) * DAY + time;
    // Half a day of room, so that lines a little out of order do not jump to another day.
    if (newer) return at - near > DAY / 2 ? at - DAY : at;
    return near - at > DAY / 2 ? at + DAY : at;
  }
  const part = new Date((YEAR_2000 + time) * 1000);
  const inThe = (y: number) => Date.UTC(y, part.getUTCMonth(), part.getUTCDate(), part.getUTCHours(), part.getUTCMinutes(), part.getUTCSeconds()) / 1000;
  const year = new Date(near * 1000).getUTCFullYear(), here = inThe(year);
  if (newer) return here - near > 2 * DAY ? inThe(year - 1) : here;
  return near - here > 180 * DAY ? inThe(year + 1) : here;
}

const blank = (): Said => ({ time: -1, lacks: "", level: OTHER, timeText: "", logger: "", thread: "", message: "", inside: [] });

const LEVEL_TOKEN = new RegExp(String.raw`(?:\[\s*(${WORDS})\s*\]|(${WORDS})(?=$|[\s:|,\])-]))`, "iy");
const BRACKET = /\[([^[\]]{0,80})\]|\(([\w .:#-]{1,60})\)(?=\s)/y;
const LOGGER = /((?:[A-Za-z_$][\w$-]*\.)+[\w$<>-]+|[A-Za-z_$][\w$./-]{1,60})(?:\[[^\]]{0,40}\])?(?:\s+[-:|]\s+|:\s+|\s+\|\s*)/y;
/** A class or package name with no mark after it (Tomcat): two dots at least, so that a file or a site is not taken for one. */
const DOTTED_LOGGER = /((?:[a-z_$][\w$]*\.){2,}(?:[\w$<>]+\.)*[\w$<>]+)\s+/y;
const GAP = /[\s|:-]*/y;
/** Spring's process id, nginx's process and connection numbers. */
const NUMBERS = /(?:\d+ ---\s*|\d+#\d+: (?:\*\d+ )?)/y;
const SOME_LEVEL = new RegExp(String.raw`(?:^|[\s[(|<=/"])(${WORDS})(?=$|[\s\])|>:,/"])`);

const at = (re: RegExp, text: string, from: number): RegExpExecArray | null => { re.lastIndex = from; return re.exec(text); };

/** What follows the time: the level, the thread and the logger, in any order that is usual, and the message. */
function rest(out: Said, line: string, from: number): Said {
  let i = from;
  for (let n = 0; n < 7; n++) {
    i += at(GAP, line, i)?.[0].length ?? 0;
    const level = !out.level && at(LEVEL_TOKEN, line, i);
    // A word in small letters is a level only with a bracket round it or a mark after it: "error reading the file" is a message.
    if (level && (level[1] || level[2] === level[2]?.toUpperCase() || /^\s*[:|]|^\s+-\s/.test(line.slice(i + level[0].length, i + level[0].length + 6)))) { out.level = levelOf(level[1] ?? level[2] ?? ""); i += level[0].length; continue; }
    const numbers = at(NUMBERS, line, i);
    if (numbers) { i += numbers[0].length; continue; }
    const bracket = at(BRACKET, line, i);
    if (bracket) {
      const words = (bracket[1] ?? bracket[2] ?? "").trim(), parts = words.split(":");
      // Apache writes [core:error] and [pid 12:tid 34].
      const last = parts.length === 2 ? levelOf(parts[1] ?? "") : OTHER;
      if (last && !out.level) { out.level = last; if (!out.logger) out.logger = parts[0] ?? ""; }
      else if (!out.thread) out.thread = words;
      else break;
      i += bracket[0].length;
      continue;
    }
    const logger = !out.logger && (at(LOGGER, line, i) ?? at(DOTTED_LOGGER, line, i));
    if (logger && !/^(?:https?|ftp|jdbc|file)$/i.test(logger[1] ?? "") && !/^\w*(?:Exception|Error)$/.test(logger[1]?.split(".").pop() ?? "")) {
      out.logger = logger[1] ?? ""; i += logger[0].length;
      // Laravel writes "production.ERROR: …".
      const end = out.logger.slice(out.logger.lastIndexOf(".") + 1);
      if (!out.level && end.length < out.logger.length && end === end.toUpperCase() && levelOf(end)) { out.level = levelOf(end); out.logger = out.logger.slice(0, -end.length - 1); }
      continue;
    }
    break;
  }
  out.message = line.slice(i);
  if (!out.level) { const word = SOME_LEVEL.exec(out.message.slice(0, 80))?.[1]; if (word) out.level = levelOf(word); }
  return out;
}

const HEADER = /^(?:Exception in thread "[^"]*" |Uncaught |Unhandled \w+ |panicked at )?(?:[A-Za-z_$][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error|Throwable|Interrupt|Failure|Exit)\b(?::|\s*$|\s\()/;
const TROUBLE = /^(?:\w[\w./-]*(?:\[\d+\])?: )?(?:error|fatal(?: error)?|panic|critical)\b\s?[:[(]|^goroutine \d+ \[|^Traceback \(most recent call last\)/i;
const CAUTION = /^(?:\w[\w./-]*(?:\[\d+\])?: )?warn(?:ing)?\b\s?[:[(]/i;
/** Lines that say nothing of a level but are plain about themselves: `error: …`, an exception, a Python trace. */
export const guessLevel = (text: string): Level => (HEADER.test(text) || TROUBLE.test(text) ? ERROR : CAUTION.test(text) ? WARNING : OTHER);

const TIMES = ["time", "timestamp", "@timestamp", "ts", "datetime", "date", "t", "eventTime", "asctime", "@t"], LEVELS = ["level", "severity", "lvl", "levelname", "log.level", "loglevel", "logLevel", "@l", "priority"];
const MESSAGES = ["message", "msg", "@m", "@mt", "event", "text", "body", "description"], LOGGERS = ["logger", "logger_name", "loggerName", "name", "module", "component", "service", "SourceContext", "category"];
type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
function pick(o: Fields, names: readonly string[]): unknown {
  for (const n of names) { const v = o[n]; if (v !== undefined && v !== null && v !== "") return v; }
  return undefined;
}
const plain = (v: unknown): string => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v) ?? "");

/** A time given on its own: text in one of the forms above, or a number of seconds, milliseconds or nanoseconds. */
function timeOf(v: unknown): Pick<Said, "time" | "lacks" | "timeText"> {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{10}(?:\d{3}|\d{6}|\d{9}|\.\d+)?$/.test(v) ? Number(v) : Number.NaN;
  if (n > 1e9) { const ms = n < 1e11 ? n * 1000 : n < 1e14 ? n : n < 1e17 ? n / 1e3 : n / 1e6; return { time: localWall(ms), lacks: "", timeText: "" }; }
  const said = typeof v === "string" ? timed(`${v} `, "") : null;
  return said ? { time: said.time, lacks: said.lacks, timeText: v as string } : { time: -1, lacks: "", timeText: "" };
}

function ofFields(o: Fields): Said | null {
  const out = blank(), when = timeOf(pick(o, TIMES)), log = isFields(o.log) ? o.log : {};
  let level = pick(o, LEVELS) ?? pick(log, ["level"]);
  if (isFields(level)) level = pick(level, ["name"]);
  Object.assign(out, when);
  out.level = typeof level === "number" ? levelOfNumber(level) : typeof level === "string" ? (/^\d+$/.test(level) ? levelOfNumber(Number(level)) : levelOf(level)) : OTHER;
  const err = pick(o, ["err", "error", "exception", "exc_info", "stack_trace", "stackTrace", "stack", "@x"]);
  const stack = typeof err === "string" ? err : isFields(err) ? plain(pick(err, ["stack", "stack_trace", "stackTrace"]) ?? pick(err, ["message"])) : "";
  const message = pick(o, MESSAGES);
  if (when.time < 0 && !out.level && message === undefined) return null;
  out.message = message === undefined ? "" : isFields(message) ? plain(pick(message, ["message", "msg"]) ?? message) : plain(message);
  const more = stack ? stack.split(/\r?\n/).filter((l) => l.trim()) : [];
  if (!out.message) out.message = more.shift() ?? "";
  out.inside = more;
  const logger = pick(o, LOGGERS) ?? pick(log, ["logger"]);
  if (typeof logger === "string") out.logger = logger;
  const thread = pick(o, ["thread", "thread_name", "threadName"]);
  if (typeof thread === "string") out.thread = thread;
  if (!out.level && more.length) out.level = ERROR;
  // What an HTTP server writes as JSON: the status is what tells good from bad.
  const status = Number(pick(o, ["status", "statusCode", "status_code"])), method = pick(o, ["method", "request_method"]), path = pick(o, ["path", "url", "uri", "request_uri"]);
  if (Number.isInteger(status) && status >= 100 && status < 600 && typeof method === "string" && typeof path === "string") {
    out.request = { status, method, path };
    if (!out.level || out.level === INFO) out.level = ofStatus(status);
    if (!out.message) out.message = `${status} ${method} ${path}`;
  }
  return out;
}
const ofStatus = (status: number): Level => (status >= 500 ? ERROR : status >= 400 ? WARNING : INFO);

const FIELD = /([\w.@-]{1,60})=(?:"((?:[^"\\]|\\.)*)"|(\S*))/g;
function ofLogfmt(line: string): Said | null {
  const o: Fields = {};
  for (const m of line.matchAll(FIELD)) if (m[1] && !(m[1] in o)) o[m[1]] = m[2]?.replace(/\\(["\\])/g, "$1") ?? m[3] ?? "";
  return "msg" in o || "message" in o || "level" in o ? ofFields(o) : null;
}

/** A line that starts with its time. `line` in full when `words` is left out. */
function timed(line: string, words = line): Said | null {
  const out = blank();
  const done = (m: RegExpExecArray, time: number, level?: string): Said | null => {
    if (time < 0) return null;
    out.time = time;
    if (level) out.level = levelOf(level);
    out.timeText = m[0].trim();
    return words ? rest(out, line, m[0].length) : out;
  };
  const c = line.charCodeAt(0);
  if ((c < 48 || c > 57) && c !== 91 && c !== 40 && c !== 60 && !(c >= 65 && c <= 90) && !(c >= 97 && c <= 122)) return null;
  let m = ISO.exec(line);
  if (m) return done(m, wall(Number(m[2]), Number(m[3]) - 1, Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])), m[1]);
  m = DAY_FIRST.exec(line);
  if (m) return done(m, wall(Number(m[4]), month(m[3] ?? ""), Number(m[2]), Number(m[5]), Number(m[6]), Number(m[7])), m[1]);
  m = SYSLOG.exec(line);
  if (m) {
    out.time = inYear(month(m[1] ?? ""), m[2] ?? "", m[3] ?? "", m[4] ?? "", m[5] ?? "");
    if (out.time < 0) return null;
    out.lacks = "year"; out.timeText = m[0].trim();
    const who = /^(\S+) ([\w./()-]{1,60})(?:\[(\d+)\])?: ?/.exec(line.slice(m[0].length));
    if (who) { out.logger = who[2] ?? ""; out.message = line.slice(m[0].length + who[0].length); const w = SOME_LEVEL.exec(out.message.slice(0, 60))?.[1]; if (w) out.level = levelOf(w); return out; }
    return rest(out, line, m[0].length);
  }
  if (c === 91) { m = APACHE.exec(line); if (m) return done(m, wall(Number(m[7]), month(m[1] ?? ""), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]))); }
  m = CLOCK_ONLY.exec(line);
  if (m) { out.lacks = "day"; return done(m, clock(m[2] ?? "", m[3] ?? "", m[4] ?? ""), m[1]); }
  m = EPOCH.exec(line);
  if (m && Number(m[1]) < 4.1e9) return done(m, localWall(Number(m[1]) * 1000));
  m = DOTTED.exec(line);
  if (m) return done(m, wall(Number(m[4]), Number(m[3]) - 1, Number(m[2]), Number(m[5]), Number(m[6]), Number(m[7])), m[1]);
  m = JUL.exec(line);
  if (m) {
    const h = Number(m[4]) % 12 + (m[7] === "PM" ? 12 : 0), time = wall(Number(m[3]), month(m[1] ?? ""), Number(m[2]), h, Number(m[5]), Number(m[6]));
    if (time < 0) return null;
    return { ...out, time, timeText: line.slice(0, line.length - (m[8]?.length ?? 0)).trim(), logger: (m[8] ?? "").split(" ")[0] ?? "", message: m[8] ?? "", goesOn: true };
  }
  m = LOGCAT.exec(line);
  if (m) {
    const time = inYear(Number(m[1]) - 1, m[2] ?? "", m[3] ?? "", m[4] ?? "", m[5] ?? "");
    return time < 0 ? null : { ...out, time, lacks: "year", level: levelOf(m[9] ?? ""), timeText: line.slice(0, 14), logger: m[10] ?? "", message: m[11] ?? "" };
  }
  m = GLOG.exec(line);
  if (m) {
    const time = inYear(Number(m[2]) - 1, m[3] ?? "", m[4] ?? "", m[5] ?? "", m[6] ?? "");
    return time < 0 ? null : { ...out, time, lacks: "year", level: levelOf(m[1] ?? ""), timeText: line.slice(1, 14), logger: m[9] ?? "", message: m[10] ?? "" };
  }
  return null;
}

/** The first line of an entry: it has a time, a level, or fields that say so. Null for a line that is only text. */
export function readLine(line: string): Said | null {
  if (!line || line.length > 200_000) return null;
  const c = line.charCodeAt(0);
  if (c === 123) { // {
    if (line.charCodeAt(line.length - 1) !== 125) return null;
    try { const v: unknown = JSON.parse(line); return isFields(v) ? ofFields(v) : null; } catch { return null; }
  }
  if (c === 32 || c === 9) return null;
  const access = line.indexOf("] \"") > 0 ? ACCESS.exec(line) : null;
  if (access) {
    const status = Number(access[12]), method = access[10] ?? "", path = access[11] ?? "";
    const time = wall(Number(access[6]), month(access[5] ?? ""), Number(access[4]), Number(access[7]), Number(access[8]), Number(access[9]));
    if (time >= 0) return { ...blank(), time, level: ofStatus(status), timeText: line.slice(line.indexOf("[") + 1, line.indexOf("]")), message: `${status} ${method} ${path}`, thread: access[1] ?? "", request: { status, method, path } };
  }
  const first = timed(line);
  if (first) { if (!first.level) first.level = guessLevel(first.message); return first; }
  if (LOGFMT.test(line)) { const said = ofLogfmt(line); if (said) return said; }
  const level = LEVEL_FIRST.exec(line);
  if (level) return rest({ ...blank(), level: levelOf((level[1] ?? level[2] ?? level[3] ?? "").replace("!", "")) }, line, level[0].length);
  return null;
}

/** The second line of `java.util.logging`: "SEVERE: Could not start". */
const JUL_WORDS = /^(SEVERE|WARNING|INFO|CONFIG|FINE|FINER|FINEST): (.*)$/;
export function readSecond(line: string): { level: Level; message: string } | null {
  const m = JUL_WORDS.exec(line);
  return m ? { level: levelOf(m[1] ?? ""), message: m[2] ?? "" } : null;
}

const TRACE = /^\s+at\s|^\s*\.{3} \d+ (?:more|common)|^(?:Caused by|Suppressed|Wrapped by): |^\s+(?:Caused by|Suppressed): |^\s+File "|^During handling of the above|^The above exception was|^\s+-->|^\s{2,}\d+: /;
const CLOSING = /^[\])}>]/;
/** An exception's own first line: `java.lang.IllegalStateException: no session`. */
export const isException = (line: string): boolean => HEADER.test(line);
/**
 * Does this line, which has no time or level of its own, belong to the entry above it? `known`: the file's lines start with a
 * time or a level, so an indented or empty one goes on from the line above. A plain line in such a file (what a program printed
 * in between) stays a line of its own, or it would be hidden under one it has nothing to do with.
 */
export function goesUnder(line: string, known: boolean, aboveIsTrouble: boolean): boolean {
  if (TRACE.test(line)) return true;
  if (HEADER.test(line) || line.startsWith("Traceback (")) return aboveIsTrouble;
  if (!known) return false;
  const c = line.charCodeAt(0);
  return line === "" || c === 32 || c === 9 || CLOSING.test(line);
}

/** The class of an exception, and of what caused it, in a line of a trace. */
export function exceptionIn(line: string): { name: string; cause: boolean; message: string } | null {
  const m = /^\s*(?:Exception in thread "[^"]*" )?(Caused by: )?((?:[A-Za-z_$][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error|Throwable|Interrupt|Failure))(?:: ?(.*))?$/.exec(line);
  return m ? { name: (m[2] ?? "").split(".").pop() ?? "", cause: !!m[1], message: m[3] ?? "" } : null;
}
const FRAME = /^\s+at (?:([\w$.<>/ ]+)\(|(\S+))|^\s+File "([^"]+)", line \d+(?:, in (\S+))?/;
/** Where a trace passes: "OrderService.total". Lambdas and generated classes are written without their numbers. */
export function frameIn(line: string): string | null {
  const m = FRAME.exec(line);
  if (!m) return null;
  const name = m[1] ?? (m[3] ? `${m[4] ?? ""} ${m[3].split(/[\\/]/).pop() ?? ""}`.trim() : m[2] ?? "");
  const own = name.slice(name.lastIndexOf("/") + 1).replace(/\$\$.*|\$?\d+/g, "").trim();
  return own.includes(".") && !own.includes(" ") ? own.split(".").slice(-2).join(".") : own;
}

/** How many of these lines start with a time or a level, from 0 to 1. Lines that belong to one above do not count against it. */
export function logness(lines: readonly string[]): number {
  let heads = 0, all = 0, above = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    const said = readLine(line);
    if (said) { heads++; all++; above = said.level >= WARNING; } else if (!goesUnder(line, true, above)) all++;
  }
  return all ? heads / all : 0;
}
