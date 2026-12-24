// Customs (labs, moonshots.html#customs), round fifty-seven: walls on what MCP tools keep.
//
// Round fifty-three walled the items a run in a Room writes through other apps' actions, and named "MCP tools" as not
// built. The host lists each tool of a person's MCP server as the action `mcp.<server>.<tool>` (`appId: "mcp"`, CONTRACT
// § 3.10), so those calls already went through the stores walls, but none of them fired: a tool is named in snake or camel
// case (`create_issue`, `addComment`), which the stores rules do not read as a writing word, and a tool returns
// `{isError, text, content}` with the item inside `text` as JSON, never as an object the stores rules could see. So a run in
// Client Atlas could file "400 seats at 12% off" as an issue in a person's tracker, and a later run in Client Birch could
// list that tracker and read it back. The wall had a door through every outside tool.
//
// This module reads MCP calls the way the stores walls need (pure; no I/O; customs-stores.ts records and stops):
// - a write: a tool whose name holds a writing word in any case (`create_issue`, `addComment`, `pages-update`), with a side
//   effect (the host gives every MCP tool one unless the person set it to none);
// - the item it wrote: the id it names (`id`, or `<noun>_id` / `<noun>Id` for a noun of the tool's own name) or the one its
//   JSON result returns (`id`, `identifier`, `key`, `uuid`, `sha`, `<noun>_id`, an object under its noun, or its one object
//   with an id). An MCP id must hold a digit, so a word such as "priority" is never taken for one;
// - what stays out of a result: in JSON text, every object that is such an item, and every string that names one; in plain
//   text, every line that names one; any other content block that names one. Counted per Room, never its text or id;
// - what a call names: any id anywhere in its input, as a value or inside one (a query, an address), since an outside tool
//   may take an id under any name.
// This only narrows what a run reads or sends; nothing here widens it. With no Room (the lab off) nothing reaches here.

/** The app id the host gives every MCP tool. */
export const MCP_APP_ID = "mcp";
/** The longest result text read as JSON; a longer one is walled line by line. */
export const MAX_MCP_JSON = 256 * 1024;
/** What a walled string reads in place of its words. */
export const MCP_KEPT = "[kept in another room]";
/** How deep a result or an input is looked through. */
const MAX_DEPTH = 6;

/** The words of a tool's name that say it puts words into an item. Broader than the stores list: only narrows. */
const MCP_WRITE_WORDS = new Set([
  "create", "add", "save", "update", "edit", "write", "append", "insert", "upsert", "put", "patch", "set", "new",
  "comment", "reply", "post", "publish", "send", "draft", "upload", "attach", "commit", "push", "submit", "plan", "queue",
  "close", "promote", "rename", "copy", "duplicate", "move", "merge", "fork",
]);
/** The keys under which an object carries its own id. */
const OWN_ID_KEYS = ["id", "identifier", "key", "uuid", "sha"];
const ITEM_ID = /^[A-Za-z0-9_.:-]{6,128}$/;

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** An id an MCP tool gives an item: long enough to name one, and holding a digit, so never a plain word. */
export function mcpItemId(v: unknown): string | undefined {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 100000) return String(v);
  return typeof v === "string" && ITEM_ID.test(v) && /\d/.test(v) ? v : undefined;
}

/** Is this one of a person's MCP tools (`mcp.<server>.<tool>`)? */
export function isMcpAction(action: { id: string; appId?: string }): boolean {
  return action.appId === MCP_APP_ID && /^mcp\.[^.]+\.[^.]/.test(action.id);
}

/** The server's name, as a key a stop may carry: `mcp-linear`. */
export function mcpServerKey(actionId: string): string {
  const server = (actionId.split(".")[1] ?? "").replace(/[^A-Za-z0-9-]/g, "-").slice(0, 40);
  return `mcp-${server || "server"}`;
}

/** The words of a tool's name, lower case: `create_issue`, `createIssue` and `create-issue` are create, issue. */
export function mcpToolWords(actionId: string): string[] {
  const tool = actionId.split(".").slice(2).join(".");
  return tool
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
}

/** Does this MCP call put words into an item? A side effect, and a writing word in the tool's name. */
export function isMcpWrite(action: { id: string; sideEffect?: string }): boolean {
  return !!action.sideEffect && action.sideEffect !== "none" && mcpToolWords(action.id).some((w) => MCP_WRITE_WORDS.has(w));
}

/** Nouns of a tool's name, singular too. */
function nouns(words: readonly string[]): string[] {
  const ok = words.filter((w) => /^[a-z]{2,30}$/.test(w) && !MCP_WRITE_WORDS.has(w));
  return [...new Set(ok.flatMap((w) => (w.endsWith("s") ? [w, w.slice(0, -1)] : [w])))];
}

/** `<noun>_id` and `<noun>Id`. */
const refKeys = (noun: string): string[] => [`${noun}_id`, `${noun}Id`, `${noun}_uuid`, `${noun}Uuid`];

/** The keys a result's JSON stands under: `structured` as the host passes it on (`wrap_result`), `structuredContent` as a server names it. */
const STRUCTURED = ["structured", "structuredContent"] as const;

/** The result's JSON: what the host passes on beside the text, else `text` read as JSON. `undefined` when neither. */
export function mcpResultJson(output: unknown): unknown {
  if (!plain(output)) return undefined;
  for (const k of STRUCTURED) if (plain(output[k]) || Array.isArray(output[k])) return output[k];
  return parseJson(output.text);
}

function parseJson(text: unknown): unknown {
  if (typeof text !== "string" || text.length > MAX_MCP_JSON) return undefined;
  const t = text.trim();
  if (!(t.startsWith("{") || t.startsWith("["))) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

/** The ids an object carries as its own. */
function ownIds(v: Record<string, unknown>): string[] {
  return OWN_ID_KEYS.map((k) => mcpItemId(v[k])).filter((x): x is string => !!x);
}

/**
 * The items an MCP write names or returns. What it names: `id`, or `<noun>_id` for a noun of the tool's own name (so a
 * comment made with `issue_id` walls the comment it returns, and the issue only when the tool's name says issue). What it
 * returns: an object's own ids, `<noun>_id` for a noun of the server's or tool's name, an object under such a noun, or its
 * one object with an id. A list back is no item.
 */
export function mcpWrittenItems(action: { id: string }, input: unknown, output: unknown): string[] {
  if (plain(output) && output.isError === true) return [];
  const own = nouns(mcpToolWords(action.id));
  const all = [...new Set([...nouns([action.id.split(".")[1] ?? ""]), ...own])];
  const out = new Set<string>();
  const take = (v: unknown) => {
    const id = mcpItemId(v);
    if (id) out.add(id);
  };
  if (plain(input)) {
    take(input.id);
    for (const n of own) for (const k of refKeys(n)) take(input[k]);
  }
  const json = mcpResultJson(output);
  if (plain(json)) {
    for (const id of ownIds(json)) out.add(id);
    for (const n of all) {
      for (const k of refKeys(n)) take(json[k]);
      const inner = json[n];
      if (plain(inner)) for (const id of ownIds(inner)) out.add(id);
    }
    const inners = Object.values(json).filter((v): v is Record<string, unknown> => plain(v) && ownIds(v).length > 0);
    if (inners.length === 1) for (const id of ownIds(inners[0])) out.add(id);
  }
  return [...out];
}

/** Every string in an input (values, and keys' values in lists), to the depth a call can carry. */
function inputStrings(v: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > MAX_DEPTH || out.length > 500) return out;
  if (typeof v === "string") out.push(v);
  else if (typeof v === "number" && Number.isSafeInteger(v)) out.push(String(v));
  else if (Array.isArray(v)) for (const x of v) inputStrings(x, depth + 1, out);
  else if (plain(v)) for (const x of Object.values(v)) inputStrings(x, depth + 1, out);
  return out;
}

/** Does the input name an id at all (for a record that cannot be read): `id`, `identifier`, `key`, `<x>_id`, `<x>Id`. */
export function mcpNamesAnId(input: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (Array.isArray(input)) return input.some((x) => mcpNamesAnId(x, depth + 1));
  if (!plain(input)) return false;
  return Object.entries(input).some(([k, v]) => ((OWN_ID_KEYS.includes(k) || /^[a-z][A-Za-z0-9]{0,40}(_id|Id|_uuid|Uuid)$/.test(k)) && mcpItemId(v) !== undefined) || mcpNamesAnId(v, depth + 1));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds walled ids in text as whole tokens (not inside a longer id), without regard to case. */
export class IdFinder {
  private re: RegExp | undefined;
  constructor(ids: Iterable<string>) {
    const list = [...new Set(ids)].filter((id) => id.length >= 6).sort((a, b) => b.length - a.length);
    this.re = list.length ? new RegExp(`(?<![A-Za-z0-9_-])(?:${list.map(escapeRe).join("|")})(?![A-Za-z0-9_-])`, "gi") : undefined;
  }
  get empty(): boolean {
    return !this.re;
  }
  /** The ids found in `text`, lower case. */
  find(text: string): string[] {
    if (!this.re) return [];
    return [...text.matchAll(this.re)].map((m) => m[0].toLowerCase());
  }
}

/** The first walled id an MCP call names anywhere in its input, lower case, or `undefined`. */
export function mcpCallNames(finder: IdFinder, input: unknown): string | undefined {
  if (finder.empty) return undefined;
  for (const s of inputStrings(input)) {
    const hit = finder.find(s)[0];
    if (hit) return hit;
  }
  return undefined;
}

/** What walling a result found: the result, and the walled ids met in it, lower case. */
export interface McpWalled {
  output: unknown;
  found: Set<string>;
}

/**
 * The result with every walled item taken out: from JSON (text or `structuredContent`), each object whose own id is walled
 * and each string that names one; from plain text, each line that names one; any other content block that names one. A
 * result that is itself a walled item reads `MCP_KEPT`. `isError`, `untrusted` and the rest are left as they are.
 */
export function wallMcpResult(finder: IdFinder, output: unknown): McpWalled {
  const found = new Set<string>();
  if (finder.empty || !plain(output)) return { output, found };
  const hits = (s: string): boolean => {
    const f = finder.find(s);
    for (const id of f) found.add(id);
    return f.length > 0;
  };
  const walledObject = (v: unknown): boolean => plain(v) && ownIds(v).some((id) => hits(id));
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") return hits(v) ? MCP_KEPT : v;
    if (typeof v === "number") return Number.isSafeInteger(v) && hits(String(v)) ? MCP_KEPT : v;
    if (depth > MAX_DEPTH) return hits(JSON.stringify(v) ?? "") ? MCP_KEPT : v;
    if (Array.isArray(v)) return v.filter((x) => !walledObject(x)).map((x) => walk(x, depth + 1));
    if (!plain(v)) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (hits(k) || walledObject(x)) continue;
      out[k] = walk(x, depth + 1);
    }
    return out;
  };
  const wallJson = (json: unknown): unknown => (walledObject(json) ? { customs: MCP_KEPT } : walk(json, 0));
  const wallText = (text: string): string => {
    const json = parseJson(text);
    if (json !== undefined) {
      const before = found.size;
      const next = wallJson(json);
      // Formatting is kept when nothing in it was walled; a line the walk could not reach is left out after it.
      if (found.size === before && !hits(text)) return text;
      return JSON.stringify(next, null, 2).split("\n").filter((line) => !hits(line)).join("\n");
    }
    return text.split("\n").filter((line) => !hits(line)).join("\n");
  };
  const next: Record<string, unknown> = { ...output };
  if (typeof output.text === "string") next.text = wallText(output.text);
  if (Array.isArray(output.content)) {
    next.content = output.content
      .map((b) => {
        if (plain(b) && b.type === "text" && typeof b.text === "string") return { ...b, text: wallText(b.text) };
        return hits(JSON.stringify(b) ?? "") ? undefined : b;
      })
      .filter((b) => b !== undefined);
  }
  for (const k of STRUCTURED) if (output[k] !== undefined) next[k] = wallJson(output[k]);
  return { output: found.size ? next : output, found };
}
