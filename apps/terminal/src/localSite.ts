// Labs: Open what just started. The web addresses on this computer that a running command printed ("Local: http://localhost:5173/").
// Pure: sessionLog.ts reads the lines, localSiteButton.tsx shows the button.
//
// Only whole addresses with a scheme and a port count: "listening on 127.0.0.1:5432" may be a database. Everything after the
// port (a path, Jupyter's token) is opened but never shown.

/** How many servers of one command are kept: the first one it named, and the last few after it. */
export const SITES_MAX = 5;
const URL_MAX = 2048;

export interface Site {
  /** "localhost:5173": all that is ever shown. */
  readonly label: string;
  /** What opens, with its path and query. */
  readonly url: string;
}

const HOST = String.raw`localhost|(?:[a-z0-9-]+\.)+localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]`;
// After the port comes a path, query or fragment, or the address is over. "localhost:3000@evil.example" and "localhost:3000.example" are somewhere else.
const ADDRESS = new RegExp(String.raw`(?<![\w.@/-])(https?)://(${HOST}):(\d{1,5})(?![\w@:-]|\.\w)([/?#][^\s"'<>\x60|^{}]*)?`, "gi");
const CLOSERS: Record<string, string> = { ")": "(", "]": "[" };

/** Take off what belongs to the sentence: "(http://localhost:3000/)." ends at the slash. */
function ending(rest: string): string {
  let s = rest;
  for (;;) {
    const c = s[s.length - 1];
    if (!c) return s;
    const opener = CLOSERS[c];
    if (/[.,;:!?*…]/.test(c) || (opener && s.split(c).length > s.split(opener).length)) s = s.slice(0, -1);
    else return s;
  }
}

const parses = (url: string): boolean => { try { return !!new URL(url); } catch { return false; } };

/** The local addresses in one line, in order. `end` is where each one stops, for a caller that knows more may still arrive. */
export function findSites(line: string): (Site & { end: number })[] {
  if (!line.includes("://")) return [];
  const out: (Site & { end: number })[] = [];
  for (const m of line.matchAll(ADDRESS)) {
    const [whole, scheme = "", printed = "", port = "", tail = ""] = m;
    const n = Number(port);
    if (n < 1 || n > 65535) continue;
    // 0.0.0.0 and [::] mean "every address of this computer": a server says them, a browser cannot go to them.
    const host = /^(?:0\.0\.0\.0|\[::\])$/.test(printed) ? "localhost" : printed.toLowerCase();
    const label = `${host}:${n}`;
    const url = `${scheme.toLowerCase()}://${label}${ending(tail) || "/"}`;
    if (url.length > URL_MAX || !parses(url)) continue;
    out.push({ label, url, end: m.index + whole.length });
  }
  return out;
}

const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\]):/;
/** localhost, 127.0.0.1 and [::1] on one port are the same server, however many ways it says so. */
const server = (s: Site): string => s.label.replace(LOOPBACK, "localhost:");
/** One server, however each address says its name. */
export const sameServer = (a: Site, b: Site): boolean => server(a) === server(b);
const carriesKey = (s: Site): boolean => /[?&#][^=]*(?:token|key|secret|password|auth)[^=]*=/i.test(s.url);

/** The list after `found` was printed; the same array when nothing changed. */
export function withSites(list: readonly Site[], found: readonly Site[]): readonly Site[] {
  let next = list;
  for (const { label, url } of found) {
    const i = next.findIndex((s) => server(s) === server({ label, url }));
    const was = next[i];
    if (!was) next = next.length < SITES_MAX ? [...next, { label, url }] : [...next.slice(0, 1), ...next.slice(2), { label, url }];
    // Jupyter names its address more than once, and only the one with the token lets you in.
    else if (!carriesKey(was) && carriesKey({ label, url })) next = next.map((s, j) => (j === i ? { label, url } : s));
  }
  return next;
}
