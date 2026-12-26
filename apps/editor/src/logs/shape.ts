// The shape of an error: its words with everything that changes from one time to the next (numbers, ids, names in quotes,
// addresses) left out, so that 4,000 lines come down to the few things that went wrong. No imports beyond ./parse.
import { exceptionIn, frameIn, type Said } from "./parse";

/** Stands for a part that changes. The view draws it as a quiet "…". */
export const GAP = "\u2026";
const PARTS = new RegExp([
  String.raw`"[^"\n]{0,300}"`, "`[^`\\n]{0,300}`", String.raw`(?<!\w)'[^'\n]{0,300}'(?!\w)`, String.raw`“[^”\n]{0,300}”`,
  String.raw`\b[a-z][a-z0-9+.-]{1,12}:\/\/[^\s"'<>)\],]+`, // an address on the web
  String.raw`[\w.+-]+@[\w-]+\.[\w.-]*\w`, // an e-mail address
  String.raw`\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b`,
  String.raw`\b\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?`,
  String.raw`\/?\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b`, String.raw`(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{1,4}(?![\w:])`,
  String.raw`\b0x[0-9a-f]+\b`, String.raw`@[0-9a-f]{5,16}\b`, String.raw`\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b`,
  String.raw`\b(?=\w*\d\w*\d\w*\d)\w{6,}\b`, // a longer mix of letters and digits
  String.raw`\b\d+(?:[.,:]\d+)*(?:[a-z%µ]{1,3}\b)?`,
].join("|"), "gi");
/** Numbers that say which problem it is, not which time: `status 503`, `error 1045`, `ORA-00942`. */
const TELLS = /\b(?:status|code|error|errno|exit|signal|http|sqlstate)(?:\s?code)?["']?[\s:=#]{1,3}$/i, CODE = /\b(?!ID-)[A-Z]{2,8}-$/, SHORT = /^-?\d{1,6}$/;
const DIGITS = /\d/;

/** The words with their changing parts as "…". */
export function shapeOf(text: string): string {
  const words = text.length > 600 ? text.slice(0, 600) : text;
  const plain = words.replace(PARTS, (part: string, at: number) => {
    const before = words.slice(Math.max(0, at - 24), at);
    return SHORT.test(part) && (TELLS.test(before) || CODE.test(before)) ? part : GAP;
  });
  return plain.replace(/\u2026(?:[\s,;/x:.-]{0,3}\u2026)+/g, GAP).replace(/\s+/g, " ").trim().slice(0, 240);
}

/** `/api/orders/1234/items?x=1` as `/api/orders/…/items`. */
export function shapeOfPath(path: string): string {
  const own = path.split(/[?#]/)[0] ?? path;
  return own.split("/").map((s) => (s.length > 40 || (DIGITS.test(s) && !/^v\d{1,2}$|^[a-z-]+\d?(?:\.\w+)?$/i.test(s)) ? GAP : s)).join("/").slice(0, 200);
}

export interface Shape {
  /** Tells one kind from another. */
  key: string;
  /** What it says, with "…" for what changes. */
  words: string;
  /** "NullPointerException in OrderService.total", when it came with a trace. Empty otherwise. */
  from: string;
}

/** The kind of problem an entry is: by its words and, when it brought a trace, what was thrown and where. */
export function kindOf(said: Pick<Said, "message" | "request" | "logger">, trace: readonly string[]): Shape {
  if (said.request) {
    const words = `${said.request.status} ${said.request.method} ${shapeOfPath(said.request.path)}`;
    return { key: words, words, from: "" };
  }
  const own = exceptionIn(said.message);
  let thrown = own, cause = "", place = "";
  for (const line of trace) {
    const e = exceptionIn(line);
    if (e) { if (!thrown) thrown = e; if (e.cause) cause = e.name; }
    else if (!place) place = frameIn(line) ?? "";
  }
  const words = shapeOf(said.message) || (thrown ? thrown.name : said.logger) || GAP;
  const what = cause || (thrown && !own ? thrown.name : "");
  const from = what && place ? `${what} in ${place}` : what || (place ? `In ${place}` : "");
  return { key: `${words}\n${thrown?.name ?? ""}\n${cause}\n${place}`, words, from };
}
