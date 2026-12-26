// What a running command says about the web server it started: "Local: http://localhost:5173/", "Serving HTTP on …", or that the port
// is taken. On for everyone, so it goes by the words servers really print: a log or a test that only mentions an address says
// nothing here. (The Labs switch Open what just started takes any address; both read addresses with localSite.ts.) Pure.
//
// What is shown is what the command printed, never a check: nothing here looks at the network.
import { findSites, sameServer, type Site } from "./localSite";

export interface Serving extends Site { readonly port: number }
/** The port is taken. `port` is null when the command did not say which. */
export interface Taken { readonly port: number | null }

const START = String.raw`(?:^|[^\w-])`;
/** The words right before an address that say "I serve this". */
const SAYS = [
  // Vite, Next, Create React App, webpack ("Loopback:"), Bun, Astro (no colon, but a gap).
  /\b(?:local|loopback|server address|development server|dev server)(?:\s*:\s*|\s{2,})$/i,
  // "Listening on", "Uvicorn running on", "Ready on", "Serving HTTP on 0.0.0.0 port 8000 (", "Server is now available at:", "Rocket has launched from"
  new RegExp(String.raw`${START}(?:listening|running|ready|available|serving|served|launched|live|up)(?: (?!tests?\b|specs?\b|against\b|requests?\b)[^\s:]+){0,4}? (?:on|at|from)(?: port \d+)?\s*:?\s*$`, "i"),
  /\bserving http on \S+ port \d+ \($/i,
  // "Starting development server at", "started server on 0.0.0.0:3000, url:", "Started development server:", PHP's "Development Server (…) started"
  /\bstart(?:ed|ing)\b[^.;]{0,40}\bserver\b(?:[^;]{0,40}(?:\bon|\bat|url:))?\s*:?\s*$/i,
  /\bdevelopment server \($/i,
  // "open your browser on", "Access DemoWeb.Endpoint at"
  /\bopen your browser (?:on|at|to)\s*:?\s*$/i,
  /\baccess \S+ at\s*:?\s*$/i,
];
/** Words that make the same line about something else: a helper port, a refusal, somebody asking for the address. */
const NOT_THIS = /\b(?:debugger|inspector|devtools|metrics|proxy(?:ing)?|not|cannot|could not|unable|failed|stopp(?:ed|ing)|clos(?:ed|ing)|expect(?:ed)?|fetch(?:ing)?|requests?|get|post|put|waiting for|connect(?:ed|ing)? to)\b/i;
// A test's own line: "✓ listens on http://localhost:3000 (4 ms)".
const TEST_LINE = /^\s*(?:[✓✗×✘]|(?:not )?ok \d|PASS\b|FAIL\b|\d+\) )/;

/** "listening on port 3000", "listening on 127.0.0.1:3000", "started on port(s): 8080 (http)": no address, but the words of a server. */
const BARE = new RegExp(String.raw`${START}(?:(?:listening|running|serving)(?: http)? (?:on|at)|started on)(?: (?:the )?port(?:\(s\))?)?:? (?:(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|\*)?:)?(\d{2,5})(?![\w@:/-]|\.\w)`, "i");
/** Those words are a database's, a queue's or a mail server's as well. */
const NOT_WEB = /\b(?:postgres\w*|mysql\w*|maria\w*|redis|mongo\w*|database|db|grpc|smtp|ssh|dns|udp|kafka|hmr|websockets?|sockets?|livereload)\b/i;
const OTHER_PORTS = new Set([22, 25, 53, 1025, 1433, 1521, 2181, 3306, 5432, 5672, 6379, 9042, 9092, 9229, 11211, 27017, 50051]);

const labelOf = (host: string, port: number): string => `${/^(?:127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\*)$/.test(host) ? "localhost" : host.toLowerCase()}:${port}`;

/** A clean address to put on screen, or null: anything with a query, a sign-in, a token or odd characters stays a plain link. */
function clean(site: Site): Serving | null {
  // As it was printed: a parsed address has its odd characters tidied away.
  if (!/^https?:\/\/[\w.:[\]-]+[\w./~-]*$/.test(site.url)) return null;
  const url = new URL(site.url);
  if (url.pathname.length > 80) return null;
  if (url.pathname.split("/").some((part) => part.length >= 20 && /\d/.test(part))) return null; // reads like a key
  const port = Number(/:(\d+)$/.exec(site.label)?.[1]);
  const label = labelOf(site.label.replace(/:\d+$/, ""), port);
  return { label, url: `${url.protocol}//${label}${url.pathname}`, port };
}

/** An address alone on its line belongs to the words above it: http-server's "Available on:". */
const alone = (line: string, url: number): boolean => !/\w/.test(line.slice(0, url));

/** The server the newest of these lines speaks of: its address on this computer, or null. */
export function servingIn(lines: readonly string[]): Serving | null {
  for (const [i, line] of lines.entries()) {
    if (line.length > 2000 || TEST_LINE.test(line)) continue;
    const sites = findSites(line);
    const at = line.search(/https?:\/\//i);
    if (sites.length) {
      let before = line.slice(0, at);
      if (alone(line, at)) {
        let up = i - 1;
        while (up >= 0 && i - up < 4 && !lines[up]?.trim()) up--;
        if (up >= 0 && i - up < 4) before = `${lines[up]?.trimEnd() ?? ""} `;
      }
      // Only the last of a long line's words are about the address.
      before = before.slice(-160);
      if (NOT_THIS.test(before) || !SAYS.some((r) => r.test(before))) continue;
      const shown = sites.map(clean);
      // One of them lets you in with a key: the line is not one to make a button of.
      if (shown.includes(null)) continue;
      const first = shown.find((s) => s?.label.startsWith("localhost:")) ?? shown[0];
      if (first) return first;
      continue;
    }
    if (at >= 0) continue; // an address, but somewhere else
    const bare = BARE.exec(line), port = Number(bare?.[2]);
    if (!bare || port < 1 || port > 65535 || OTHER_PORTS.has(port) || NOT_WEB.test(line) || NOT_THIS.test(line.slice(0, bare.index + bare[0].length))) continue;
    const label = labelOf(bare[1] ?? "localhost", port);
    return { label, url: `${/\bhttps\b/i.test(line) ? "https" : "http"}://${label}/`, port };
  }
  return null;
}

const TAKEN = /\bEADDRINUSE\b|\baddress already in use\b|\bAddrInUse\b|\bport\b[^.;]{0,30}\b(?:is )?(?:already |currently )?(?:in use|being used|taken|occupied)\b|\balready (?:running|listening) on port\b/i;
/** "Port 5173 is in use, trying another one...": the server looks after it itself. */
const MOVES_ON = /\b(?:trying|instead|another (?:one|port)|next available|using (?:available )?port)\b/i;

/** The last of these lines that says the port is taken, or null. `command` fills in the port of Python's own server, which does not say. */
export function takenIn(lines: readonly string[], command: string | null): Taken | null {
  let found: Taken | null = null;
  for (const line of lines) {
    if (line.length > 2000 || TEST_LINE.test(line) || !TAKEN.test(line) || MOVES_ON.test(line)) continue;
    const said = /\bport\W{0,4}(\d{1,5})\b/i.exec(line)?.[1] ?? /['")\]]\s*,\s*(\d{2,5})\)/.exec(line)?.[1] ?? /:(\d{2,5})\b(?!:?\d*:\d)(?=[\s'"),:]|$)/.exec(line.replace(/\b\d{1,2}:\d\d(?::\d\d)?\b/g, ""))?.[1];
    const port = Number(said);
    if (said && port > 0 && port <= 65535) found = { port };
    else found ??= { port: null };
  }
  if (found?.port !== null) return found;
  const python = /\bpython[\d.]*\b.*\s-m\s+http\.server\b(.*)$/.exec(command ?? "");
  return python ? { port: Number(/(?:^|\s)(\d{1,5})(?=\s|$)/.exec(python[1] ?? "")?.[1] ?? 8000) } : found;
}

const READERS = /^(?:cat|bat|less|more|head|tail|grep|egrep|rg|ag|ack|awk|sed|echo|printf|jq|curl|wget|http|https|xh|git|gh|journalctl|lnav|man|diff|ssh|mosh|autossh|vagrant|kubectl|heroku|fly|flyctl|docker|podman|nerdctl|claude|codex|gemini|aider|opencode|cursor-agent|vitest|jest|pytest|mocha|ava|rspec|phpunit|ctest|playwright|cypress)$/;

/**
 * Whether what this command prints is about a server on this computer. Not for one that shows other people's words (a log, a
 * request), runs tests, or runs somewhere else (ssh, a container, whose port here may be another one).
 */
export function mayServe(command: string | null): boolean {
  if (command === null) return true; // the shell did not say, or it was not kept
  const last = command.split(/&&|\|\||;|\n/).map((c) => c.trim()).filter(Boolean).at(-1)?.split("|")[0]?.trim() ?? "";
  const words = last.split(/\s+/);
  while (words.length > 1 && (/^\w+=/.test(words[0] ?? "") || /^(?:sudo|env|time|nohup|npx|bunx|pnpx|exec|command)$/.test(words[0] ?? ""))) words.shift();
  const name = (words[0] ?? "").replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");
  if (/^docker$/.test(name) && words[1] === "compose" && words[2] === "up") return true;
  if (READERS.test(name)) return false;
  return !words.slice(1, 4).some((w) => /^(?:test|tests|t|vitest|jest|pytest|playwright|cypress)(?::|$)/.test(w));
}

/** Both answer at the same place, however each says its name. */
export const samePlace = (a: Site | null | undefined, b: Site | null | undefined): boolean => !!a && !!b && sameServer(a, b);

export const servingWords = (s: Serving): string => `Running at ${s.label}`;
export const takenWords = (t: Taken): string => (t.port === null ? "That port is already in use" : `Port ${t.port} is already in use`);
