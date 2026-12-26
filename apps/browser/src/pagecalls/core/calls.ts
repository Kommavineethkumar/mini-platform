// "Calls this page makes" (Labs, `labsPageCalls`): what a list of the engine's network entries says, in words. Which calls are the
// page's own, which failed or were slow, which went out again and again, where each sits in time, and what one press on the page
// caused. Pure, and without imports: what it must know from elsewhere (a site known as a tracker, an address with its keys
// covered) is handed in.

/** What the engine reports (docs/CONTRACT.md § 3.1.1, `network`), still unchecked. */
export interface RawEntry { seq?: unknown; method?: unknown; url?: unknown; status?: unknown; type?: unknown; ms?: unknown; bytes?: unknown; ts?: unknown; failed?: unknown }
export interface Call {
  seq: number; method: string; url: string; host: string; kind: string;
  /** When it was sent, in the clock of the computer the page runs on. */
  at: number;
  ms?: number; status?: number; bytes?: number;
  /** The engine says it did not arrive, or not whole. */
  broke: boolean;
}

export const SLOW_MS = 1000;
/** From this many of the same call on, that is worth a line of its own. */
export const REPEAT_MIN = 5;
/** Entries kept in memory for one page. */
export const CALLS_MAX = 2000;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** One entry, checked. `endStamped`: this engine notes when a call ended, not when it was sent. Null when there is no address in it. */
export function callFrom(raw: RawEntry | null | undefined, endStamped = false): Call | null {
  if (!raw || typeof raw !== "object" || typeof raw.url !== "string" || !raw.url || raw.url.length > 8000) return null;
  let u: URL;
  try { u = new URL(raw.url); } catch { return null; }
  if (!/^(?:https?|wss?):$/.test(u.protocol)) return null;
  const seq = num(raw.seq), ts = num(raw.ts);
  if (seq === undefined || ts === undefined) return null;
  const ms = num(raw.ms), status = num(raw.status), bytes = num(raw.bytes);
  const method = typeof raw.method === "string" && /^[A-Za-z]{1,16}$/.test(raw.method) ? raw.method.toUpperCase() : "";
  return {
    seq, method, url: raw.url, host: u.host, kind: typeof raw.type === "string" ? raw.type : "other", at: endStamped ? ts - (ms ?? 0) : ts,
    ...(ms === undefined ? {} : { ms }), ...(status && status >= 100 && status < 600 ? { status } : {}), ...(bytes === undefined ? {} : { bytes }), broke: raw.failed === true,
  };
}

export const byTime = (a: Call, b: Call): number => a.at - b.at || a.seq - b.seq;
export const endOf = (c: Call): number => c.at + (c.ms ?? 0);

// ------------------------------------------------------------------ the page's own calls, and the rest

const PICTURE = /^[^?#]*\.(?:ico|png|jpe?g|gif|webp|avif|svg|bmp)(?:[?#]|$)/i;
const READS = new Set(["", "GET", "HEAD", "OPTIONS"]);
/**
 * A call the page's own code makes, or a form it sends. Pictures, styles, scripts, fonts and trackers are the rest. Some engines
 * name a call that got no answer only "other", so a lost one counts here.
 */
export function isOwn(c: Call, tracker: (host: string) => boolean = () => false): boolean {
  if (tracker(c.host)) return false;
  // The Browser asks for a tab's picture from inside the page, which looks like a call of the page's own.
  if (READS.has(c.method) && PICTURE.test(c.url)) return false;
  if (c.kind === "fetch" || c.kind === "xhr" || c.kind === "websocket") return true;
  if (c.kind === "document" || c.kind === "other") return !READS.has(c.method) || (c.kind === "other" && c.broke && c.method !== "OPTIONS");
  return false;
}

export type State = "failed" | "slow" | "ok" | "timed";
/** How one call went. "timed": this engine only knows how long it took. */
export function stateOf(c: Call): State {
  if (c.broke || (c.status ?? 0) >= 400) return "failed";
  if ((c.ms ?? 0) >= SLOW_MS && c.kind !== "websocket") return "slow";
  return c.status === undefined ? "timed" : "ok";
}
export const timeSaid = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 59_950 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
export const sizeSaid = (b: number): string => (b < 1000 ? `${Math.round(b)} B` : b < 999_500 ? `${Math.round(b / 1000)} kB` : `${(b / 1_000_000).toFixed(1)} MB`);
const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "Failed, 500", "Slow, 3.4 s", "OK, 84 ms". */
export function resultSaid(c: Call): string {
  const took = c.ms === undefined ? "" : timeSaid(c.ms), state = stateOf(c);
  if (state === "failed") return (c.status ?? 0) >= 400 ? `Failed, ${c.status}` : c.status === undefined ? "Failed, no answer" : "Failed, cut off";
  if (state === "slow") return `Slow, ${took}`;
  if (c.kind === "websocket" && c.status === 101) return "Connected";
  if (state === "timed") return took ? `Took ${took}` : "Done";
  const word = (c.status ?? 0) >= 300 && c.status !== 304 ? "Sent on" : "OK";
  return took ? `${word}, ${took}` : word;
}
/** What the answer's number means, for a person who does not know the numbers. Empty when there is nothing to add. */
export function statusMeans(c: Call): string {
  const s = c.status ?? 0;
  if (s >= 500) return "The server had an error of its own.";
  if (s === 401) return "The server wants a sign-in first.";
  if (s === 403) return "The server does not allow this.";
  if (s === 404) return "The server has nothing at this address.";
  if (s === 409) return "It clashes with something the server already has.";
  if (s === 422 || s === 400) return "The server did not accept what was sent.";
  if (s === 429) return "Too many calls in a short time.";
  if (s >= 400) return "The server refused it.";
  if (c.broke && !s) return "It was blocked, stopped by the page, or never reached the server. Mini can't tell which.";
  if (c.broke) return "The answer began and did not come whole.";
  if (s >= 300 && s !== 304) return "The server sent it on to another address.";
  return "";
}

/** A call that was still on its way when the page moved on is not the server's failure. */
export function leftBehind(c: Call, all: readonly Call[]): boolean {
  return c.broke && c.status === undefined && all.some((d) => d.kind === "document" && d.seq !== c.seq && d.at >= c.at && d.at <= endOf(c) + 50);
}

// ------------------------------------------------------------------ the same call again

/** The address without what only keeps it from being remembered (`?_=1766558423000`), so the same call is one call. */
export function sameKey(c: Pick<Call, "method" | "url">): string {
  try {
    const u = new URL(c.url);
    for (const [k, v] of [...u.searchParams]) if (/^\d{10,}$/.test(v) || (/^(?:_|cb|nocache|cachebuster)$/i.test(k) && /^[\d.]+$/.test(v))) u.searchParams.delete(k);
    u.hash = "";
    return `${c.method} ${u}`;
  } catch { return `${c.method} ${c.url}`; }
}
export interface Group { key: string; /** In the order they were sent. */ calls: Call[]; /** The one that says the most: a failed one, else the slowest slow one, else the last. */ says: Call; state: State; failed: number; slow: number }
export function groupCalls(calls: readonly Call[]): Group[] {
  const by = new Map<string, Call[]>();
  for (const c of [...calls].sort(byTime)) { const k = sameKey(c), had = by.get(k); if (had) had.push(c); else by.set(k, [c]); }
  return [...by].map(([key, list]) => {
    const bad = list.filter((c) => stateOf(c) === "failed"), slow = list.filter((c) => stateOf(c) === "slow");
    const says = bad.at(-1) ?? [...slow].sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0))[0] ?? (list.at(-1) as Call);
    return { key, calls: list, says, state: stateOf(says), failed: bad.length, slow: slow.length };
  });
}
/** What a row says of its calls together: "2 of 14 failed, 500", else what one call says. */
export function groupSaid(g: Group): string {
  const n = g.calls.length;
  if (n === 1 || (g.failed === n && g.failed > 0)) return resultSaid(g.says);
  if (g.failed) return `${g.failed} of ${n} failed${g.says.status ? `, ${g.says.status}` : ""}`;
  if (g.slow && g.slow < n) return `${g.slow} of ${n} slow, ${timeSaid(g.says.ms ?? 0)}`;
  return resultSaid(g.says);
}

/** Calls the page makes on its own, at an even pace: there before the person pressed anything, so no press caused them. */
export function byItself(before: readonly Call[]): Set<string> {
  const out = new Set<string>();
  for (const g of groupCalls(before)) {
    const at = g.calls.map((c) => c.at), gaps = at.slice(1).map((t, i) => t - (at[i] as number));
    if (gaps.length < 2) continue;
    const mid = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] as number;
    if (mid >= 400 && gaps.every((x) => Math.abs(x - mid) <= mid * 0.35)) out.add(g.key);
  }
  return out;
}

// ------------------------------------------------------------------ what it comes to

export interface Digest {
  own: Group[];
  /** Everything else, folded. */
  files: { n: number; bytes: number; failed: Call[] };
  /** How many calls of the page's own failed, were slow. */
  failed: number; slow: number;
  /** The call that went out most often, when that is often enough to say. */
  repeated?: Group;
  /** The engine told how at least one of the page's own calls went, or there was none to tell of. */
  told: boolean;
}
export function digest(calls: readonly Call[], tracker?: (host: string) => boolean): Digest {
  const own = calls.filter((c) => isOwn(c, tracker)), rest = calls.filter((c) => !isOwn(c, tracker));
  const groups = groupCalls(own), most = [...groups].sort((a, b) => b.calls.length - a.calls.length)[0];
  // A picture for the tab that a site does not have, and what a blocker stopped, are nobody's problem.
  const lost = rest.filter((c) => (c.status ?? 0) >= 400 && !/\/favicon\.ico(?:[?#]|$)/.test(c.url) && !tracker?.(c.host));
  return {
    own: groups, files: { n: rest.length, bytes: rest.reduce((n, c) => n + (c.bytes ?? 0), 0), failed: lost },
    failed: own.filter((c) => stateOf(c) === "failed").length, slow: own.filter((c) => stateOf(c) === "slow").length,
    ...(most && most.calls.length >= REPEAT_MIN ? { repeated: most } : {}),
    told: !own.length || own.some((c) => c.status !== undefined || c.broke),
  };
}
/** The panel's first line. `when` ends it: "since the page opened". */
export function headline(d: Digest, when: string): string {
  const total = d.own.reduce((n, g) => n + g.calls.length, 0), was = (n: number) => (n === 1 ? "was" : "were");
  const end = when ? ` ${when}.` : ".";
  if (!total) return `No calls${end}`;
  if (d.failed && d.slow) return `${count(d.failed, "call")} failed and ${d.slow} ${was(d.slow)} slow${end}`;
  if (d.failed) return `${count(d.failed, "call")} failed${end}`;
  if (d.slow) return `${count(d.slow, "call")} ${was(d.slow)} slow${end}`;
  return `${d.told ? "No call failed" : "No call was slow"}${end}`;
}
/** What one thing the person did sent: "That sent 3 calls. 1 failed." */
export function watchedLine(d: Digest): string {
  const total = d.own.reduce((n, g) => n + g.calls.length, 0);
  if (!total) return "That sent no calls.";
  const bad = [d.failed ? `${d.failed} failed` : "", d.slow ? `${d.slow} ${d.slow === 1 ? "was" : "were"} slow` : ""].filter(Boolean).join(" and ");
  return `That sent ${count(total, "call")}. ${bad ? `${bad}.` : total === 1 ? (d.told ? "It went well." : "") : d.told ? "All went well." : ""}`.trim();
}
/** The folded line: "84 files, 2.1 MB". */
export function filesLine(f: Digest["files"]): string {
  return `${count(f.n, "file")}${f.bytes ? `, ${sizeSaid(f.bytes)}` : ""}${f.failed.length ? `, ${f.failed.length} missing` : ""}`;
}

// ------------------------------------------------------------------ the shared time axis

export interface Axis { /** Where a moment sits, 0 to 1. */ x(t: number): number; /** Where quiet time was left out, 0 to 1. */ breaks: number[]; /** Time shown, without what was left out. */ ms: number }
const QUIET_MS = 700, BREAK_SHARE = 0.035;
/** One axis for a list of calls. Long stretches in which nothing was under way are cut to a sliver, so what waits for what stays visible. */
export function axisOf(calls: readonly Call[]): Axis {
  const spans: { from: number; to: number }[] = [];
  for (const c of [...calls].sort(byTime)) {
    const last = spans.at(-1), to = Math.max(endOf(c), c.at + 1);
    if (last && c.at - last.to <= QUIET_MS) last.to = Math.max(last.to, to);
    else spans.push({ from: c.at, to });
  }
  const ms = spans.reduce((n, s) => n + s.to - s.from, 0);
  if (!spans.length) return { x: () => 0, breaks: [], ms: 0 };
  const cut = Math.min(BREAK_SHARE, 0.35 / spans.length), room = 1 - cut * (spans.length - 1);
  let at = 0;
  const placed = spans.map((s) => { const w = ((s.to - s.from) / ms) * room, p = { ...s, x: at, w }; at += w + cut; return p; });
  return {
    ms, breaks: placed.slice(1).map((p) => p.x - cut / 2),
    x(t) {
      let out = 0;
      for (const p of placed) { if (t < p.from) break; out = p.x + p.w * Math.min(1, (t - p.from) / (p.to - p.from)); }
      return Math.min(1, Math.max(0, out));
    },
  };
}

// ------------------------------------------------------------------ taking a call along

/** Text as one word of a command line. */
export const shellWord = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;
/** The call as a curl command, from what is known of it: how and where. Its headers, sign-in and body are not. */
export const curlOf = (method: string, url: string): string => `curl ${method && method !== "GET" ? `-X ${method} ` : ""}${shellWord(url)}`;

/** A call's name: "POST /orders", with the site when it is another one. */
export function nameOf(c: Call, pageHost: string, path: string): string {
  return `${c.method ? `${c.method} ` : ""}${c.host === pageHost ? "" : c.host}${path}`;
}
/** Failed calls as short lines for a page check: "POST /orders, 500", each once with how often. */
export function failedLines(calls: readonly Call[], pathOf: (c: Call) => string, pageHost = ""): string[] {
  return groupCalls(calls).map((g) => `${nameOf(g.says, pageHost, pathOf(g.says))}, ${g.says.status !== undefined && g.says.status >= 400 ? g.says.status : "no answer"}${g.calls.length > 1 ? ` (${g.calls.length} times)` : ""}`);
}

export interface Report { page: string; when: string; engine: string; pageHost: string; told: boolean; pathOf(c: Call): string; clock(at: number): string }
/** The failed and slow calls as plain text for a bug ticket. */
export function reportText(d: Digest, line: string, r: Report): string {
  const one = (g: Group) => g.calls.filter((c) => stateOf(c) === "failed" || stateOf(c) === "slow").map((c) => `- ${nameOf(c, r.pageHost, r.pathOf(c))}: ${resultSaid(c)}${stateOf(c) === "failed" && c.ms !== undefined ? ` after ${timeSaid(c.ms)}` : ""}, at ${r.clock(c.at)}`);
  const bad = d.own.flatMap(one), out = [line, "", `Page: ${r.page}`, `When: ${r.when}`, `Browser engine: ${r.engine}`];
  if (bad.length) out.push("", r.told ? "Failed and slow calls" : "Slow calls", ...bad.slice(0, 40));
  if (bad.length > 40) out.push(`- and ${bad.length - 40} more`);
  if (d.repeated) out.push("", `${nameOf(d.repeated.says, r.pageHost, r.pathOf(d.repeated.says))} went out ${d.repeated.calls.length} times.`);
  if (d.files.failed.length) out.push("", "Missing files", ...d.files.failed.slice(0, 20).map((c) => `- ${nameOf(c, r.pageHost, r.pathOf(c))}: ${resultSaid(c)}`));
  if (!r.told) out.push("", "This engine only tells how long each took, not whether it failed.");
  return `${out.join("\n")}\n`;
}
