// `curl …`, read into a request and written back. This is how developers hand each other a request: from a browser's
// "Copy as cURL", from API docs, from a terminal. What cannot be carried over is said in plain words, never dropped in silence.
import { encode, readPairs, readQuery, takeSignIn, withScheme, writeQuery } from "./address";
import { NO_SIGN_IN, OPTIONS, build, newReq } from "./request";
import { carriesSecret, scrubText, scrubUrl, secretValue } from "./secrets";
import { type BodyKind, METHODS, type Method, type Pair, type Req, type SignIn, type Wire, newId } from "./types";
import type { Lookup } from "./values";

export const looksLikeCurl = (text: string): boolean => /^\s*(?:[$#>%]\s+)?curl(?:\.exe)?(?:\s|$)/i.test(text);

// ---------------------------------------------------------------- words, as a shell splits them

const ANSI: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", f: "\f", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
const VAR = /^\$(?:\{(\w+)\}|([A-Za-z_]\w*))/;

/** The words of a command line: quotes, `$'…'`, escapes, line continuations (`\`, and `^` from Windows), `$NAME` as `{{NAME}}`. */
export function shellWords(text: string): { words: string[]; open: boolean } {
  const t = text.replace(/\r\n?/g, "\n");
  // Copied for cmd.exe: every special character has a `^` before it, and lines end in one.
  const dos = /\^\s*\n|\^"/.test(t);
  const s = dos ? t.replace(/\^\s*\n\s*/g, " ").replace(/\^(.)/g, "$1").replace(/\^\n/g, "\n") : t.replace(/`\n/g, " ");
  const words: string[] = [];
  let word = "", some = false, i = 0, open = false;
  const variable = (): boolean => {
    const m = VAR.exec(s.slice(i));
    if (!m) return false;
    word += `{{${m[1] ?? m[2]}}}`; some = true; i += m[0].length;
    return true;
  };
  while (i < s.length) {
    const c = s[i] as string;
    if (c === "\\" && !dos) {
      if (s[i + 1] === "\n") { i += 2; continue; }
      if (i + 1 < s.length) { word += s[i + 1]; some = true; }
      i += 2;
    } else if (c === "$" && s[i + 1] === "'") {
      i += 2; some = true;
      while (i < s.length && s[i] !== "'") {
        if (s[i] !== "\\") { word += s[i++]; continue; }
        const rest = s.slice(i + 1), hex = /^(?:x([0-9a-f]{1,2})|u([0-9a-f]{1,4})|U([0-9a-f]{1,8}))/i.exec(rest), oct = /^[0-7]{1,3}/.exec(rest);
        if (hex) { word += String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(hex[1] ?? hex[2] ?? hex[3] ?? "0", 16))); i += 1 + hex[0].length; }
        else if (oct) { word += String.fromCharCode(Number.parseInt(oct[0], 8) & 255); i += 1 + oct[0].length; }
        else { const e = rest[0] ?? ""; word += ANSI[e] ?? `\\${e}`; i += 2; }
      }
      if (i >= s.length) open = true;
      i++;
    } else if (c === "'" && !dos) {
      const end = s.indexOf("'", i + 1);
      some = true;
      word += s.slice(i + 1, end < 0 ? undefined : end);
      if (end < 0) { open = true; i = s.length; } else i = end + 1;
    } else if (c === '"') {
      i++; some = true;
      while (i < s.length && s[i] !== '"') {
        const d = s[i] as string, next = s[i + 1];
        if (d === "\\" && next === "\n") { i += 2; continue; }
        if (d === "\\" && next !== undefined && (dos ? /["\\]/ : /["\\$`]/).test(next)) { word += next; i += 2; continue; }
        if (d === "$" && !dos && variable()) continue;
        word += d; i++;
      }
      if (i >= s.length) open = true;
      i++;
    } else if (/\s/.test(c)) {
      if (some) words.push(word);
      word = ""; some = false; i++;
    } else if ((c === "|" || c === ";" || c === ">" || c === "#") && !some && !dos) {
      break; // What comes after is for the shell, not for curl.
    } else if (!(c === "$" && !dos && variable())) { word += c; some = true; i++; }
  }
  if (some) words.push(word);
  return { words, open };
}

// ---------------------------------------------------------------- reading

/** Short flags and the long ones they stand for. */
const SHORT: Record<string, string> = { X: "request", H: "header", d: "data", u: "user", F: "form", k: "insecure", L: "location", I: "head", G: "get", A: "user-agent", e: "referer", b: "cookie", m: "max-time", o: "output", O: "remote-name", s: "silent", S: "show-error", v: "verbose", i: "include", f: "fail", x: "proxy", w: "write-out", c: "cookie-jar", D: "dump-header", T: "upload-file", E: "cert", n: "netrc", N: "no-buffer", g: "globoff", q: "disable", "#": "progress-bar", r: "range", K: "config", U: "proxy-user" };
const TAKES = new Set(["request", "header", "data", "data-raw", "data-binary", "data-ascii", "data-urlencode", "json", "user", "form", "form-string", "url", "user-agent", "referer", "cookie", "max-time", "connect-timeout", "output", "proxy", "proxy-user", "write-out", "cookie-jar", "dump-header", "upload-file", "cert", "key", "cacert", "capath", "range", "config", "retry", "retry-delay", "retry-max-time", "max-redirs", "resolve", "connect-to", "interface", "ciphers", "oauth2-bearer", "url-query", "aws-sigv4", "unix-socket", "limit-rate", "tls-max", "output-dir", "noproxy", "http2-prior-knowledge-timeout"]);
/** Flags that change only what curl prints or how it talks, so nothing is lost by leaving them out. */
const QUIET = new Set(["silent", "show-error", "verbose", "include", "fail", "fail-with-body", "output", "remote-name", "write-out", "dump-header", "progress-bar", "no-progress-meter", "no-buffer", "globoff", "disable", "compressed", "http1.1", "http1.0", "http2", "http3", "http2-prior-knowledge", "location", "basic", "connect-timeout", "tlsv1.2", "tlsv1.3", "ssl-reqd", "keepalive-time", "output-dir", "max-redirs", "ipv4", "ipv6", "4", "6"]);

export type CurlRead = { ok: true; req: Req; notes: string[] } | { ok: false; error: string };

export function readCurl(text: string): CurlRead {
  const { words, open } = shellWords(text.trim().replace(/^[$#>%]\s+/, ""));
  if (!/^curl(?:\.exe)?$/i.test(words[0] ?? "")) return { ok: false, error: "This does not start with curl." };
  const notes: string[] = [], note = (s: string) => { if (!notes.includes(s)) notes.push(s); };
  const headers: Pair[] = [], data: { kind: "data" | "json" | "encoded"; text: string }[] = [], query: string[] = [], urls: string[] = [];
  let method = "", asQuery = false, head = false, signIn: SignIn = { as: "none", name: "", user: "", secret: "" }, own = false, timeoutMs = 0;
  if (open) note("A quote in the command is not closed, so its end may be missing.");
  const header = (line: string) => {
    if (line.startsWith("@")) { note("Headers in a file cannot be read from here. Add them by hand."); return; }
    const at = line.indexOf(":"), blank = line.endsWith(";") && at < 0;
    if (at < 0 && !blank) return;
    const name = (blank ? line.slice(0, -1) : line.slice(0, at)).trim(), value = blank ? "" : line.slice(at + 1).trim();
    if (name && (value || blank)) headers.push({ id: newId("p"), name, value });
  };
  const flag = (name: string, value: string) => {
    switch (name) {
      case "request": method = value.toUpperCase(); break;
      case "header": header(value); break;
      case "url": urls.push(value); break;
      case "data": case "data-ascii": case "data-binary":
        if (value.startsWith("@")) note("The body is in a file, which cannot be read from here. Paste its text under Body.");
        else data.push({ kind: "data", text: name === "data-binary" ? value : value.replace(/\n/g, value.trimStart().startsWith("{") || value.trimStart().startsWith("[") ? "\n" : "") });
        break;
      case "data-raw": data.push({ kind: "data", text: value }); break;
      case "json":
        if (value.startsWith("@")) note("The body is in a file, which cannot be read from here. Paste its text under Body.");
        else data.push({ kind: "json", text: value });
        break;
      case "data-urlencode": {
        const at = value.search(/[=@]/);
        if (at >= 0 && value[at] === "@") note("The body is in a file, which cannot be read from here. Paste its text under Body.");
        else data.push({ kind: "encoded", text: at < 0 ? encode(value) : `${at ? `${value.slice(0, at)}=` : ""}${encode(value.slice(at + 1))}` });
        break;
      }
      case "url-query": query.push(value.replace(/^\+/, "")); break;
      case "user": { const at = value.indexOf(":"); signIn = { as: "basic", name: "", user: at < 0 ? value : value.slice(0, at), secret: at < 0 ? "" : value.slice(at + 1) }; break; }
      case "oauth2-bearer": signIn = { as: "bearer", name: "", user: "", secret: value }; break;
      case "form": case "form-string": if (!method) method = "POST"; note("This command sends a form with files, which Tests cannot send yet. The rest is here."); break;
      case "upload-file": if (!method) method = "PUT"; note("This command sends a file, which Tests cannot do yet. Paste its text under Body."); break;
      case "insecure": own = true; break;
      case "get": asQuery = true; break;
      case "head": head = true; break;
      case "user-agent": header(`User-Agent: ${value}`); break;
      case "referer": header(`Referer: ${value.replace(/;auto$/, "")}`); break;
      case "cookie": if (value.includes("=")) header(`Cookie: ${value}`); else note("The cookies are in a file, which cannot be read from here."); break;
      case "range": header(`Range: bytes=${value}`); break;
      case "max-time": { const n = Number(value); if (n > 0) timeoutMs = Math.min(120_000, Math.max(1000, Math.round(n * 1000))); break; }
      case "digest": case "ntlm": case "negotiate": case "aws-sigv4": note(`This command signs in with ${name === "aws-sigv4" ? "an AWS signature" : name}, which Tests cannot do yet.`); break;
      case "cert": case "key": note("This command uses a certificate of yours, which Tests cannot send yet."); break;
      default: if (!QUIET.has(name)) note(`Left out: --${name}`);
    }
  };
  for (let i = 1; i < words.length; i++) {
    const w = words[i] as string;
    if (w === "--next" || w === "-:") { note("The command holds more than one request. This is the first."); break; }
    if (w.startsWith("--") && w.length > 2) {
      const eq = w.indexOf("="), name = eq > 0 ? w.slice(2, eq) : w.slice(2);
      if (TAKES.has(name)) flag(name, eq > 0 ? w.slice(eq + 1) : words[++i] ?? "");
      else flag(name, "");
    } else if (w.startsWith("-") && w.length > 1) {
      for (let j = 1; j < w.length; j++) {
        const name = SHORT[w[j] as string] ?? (w[j] as string);
        if (!TAKES.has(name)) { flag(name, ""); continue; }
        flag(name, j + 1 < w.length ? w.slice(j + 1).replace(/^=/, "") : words[++i] ?? "");
        break;
      }
    } else urls.push(w);
  }
  if (urls.length > 1) note("The command has more than one address. This is the first.");
  let url = (urls[0] ?? "").trim();
  if (!url) return { ok: false, error: "There is no address in that command." };
  const inUrl = takeSignIn(url);
  if (inUrl) { url = inUrl.url; if (signIn.as === "none") signIn = { as: "basic", name: "", user: inUrl.user, secret: inUrl.secret }; }

  const find = (name: string) => headers.find((h) => h.name.toLowerCase() === name);
  const json = data.some((d) => d.kind === "json"), whole = data.map((d) => d.text).join(json ? "" : "&");
  if (json) { if (!find("content-type")) headers.push({ id: newId("p"), name: "Content-Type", value: "application/json" }); if (!find("accept")) headers.push({ id: newId("p"), name: "Accept", value: "application/json" }); }
  if (asQuery && whole) query.push(whole);
  if (query.length) url = `${url}${url.includes("?") ? "&" : "?"}${query.join("&")}`;

  const wanted = method || (head ? "HEAD" : data.length && !asQuery ? "POST" : "GET");
  const known = (METHODS as readonly string[]).includes(wanted);
  if (!known) note(`Tests cannot send ${wanted}, so this is set to ${data.length ? "POST" : "GET"}.`);

  // The first credential becomes the sign-in; the others stay as headers.
  if (signIn.as === "none") {
    const i = headers.findIndex((h) => carriesSecret(h.name, h.value) && !/^(?:cookie|proxy-authorization)$/i.test(h.name));
    const h = headers[i];
    if (h) {
      const bearer = /^bearer\s+([\s\S]+)$/i.exec(h.value);
      const auth = /^authorization$/i.test(h.name);
      if (auth && bearer) { signIn = { as: "bearer", name: "", user: "", secret: bearer[1] ?? "" }; headers.splice(i, 1); }
      else if (!auth || !/^basic\s/i.test(h.value)) { signIn = { as: "header", name: h.name, user: "", secret: h.value }; headers.splice(i, 1); }
    }
  }

  const body: Req["body"] = { kind: "none", text: "", fields: [] };
  if (whole && !asQuery) {
    const type = find("content-type")?.value.toLowerCase() ?? "";
    const looks = /^\s*[[{]/.test(whole);
    const kind: BodyKind = type.includes("json") ? "json" : type.includes("form-urlencoded") || !type ? (looks ? "json" : "form") : looks && type.includes("+json") ? "json" : "text";
    if (kind === "form") { body.kind = "form"; body.fields = readPairs(whole).map((f) => ({ ...f, id: newId("p") })); }
    else { body.kind = kind; body.text = whole; }
    if (kind === "json" && !type) note("curl would call this body a form. It looks like JSON, so it is sent as JSON.");
    // The header Tests adds by itself need not stand in the list.
    if ((kind === "json" && /^application\/json;?\s*(?:charset=utf-8)?$/.test(type)) || kind === "form") { const at = headers.findIndex((h) => h.name.toLowerCase() === "content-type"); if (at >= 0) headers.splice(at, 1); }
  }
  const req = newReq({ method: (known ? wanted : data.length ? "POST" : "GET") as Method, url: withScheme(url), headers, body, signIn });
  if (own) req.options.ownCertificate = true;
  if (timeoutMs) req.options.timeoutMs = timeoutMs;
  return { ok: true, req, notes };
}

// ---------------------------------------------------------------- writing

const shellName = (name: string): string => name.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "_$1").toUpperCase() || "SECRET";
/** Stands around a name the shell has to fill in, until the text is quoted. A character no request uses. */
const MARK = "\uE000", MARKED = /\uE000(\w+)\uE000/g, ENCODED = /%EE%80%80(\w+?)%EE%80%80/g;
const gap = (name: string): string => `${MARK}${name}${MARK}`;
const marks = (url: string): string => url.replace(ENCODED, (_, n: string) => gap(n));
/** In single quotes; in double quotes when a `$NAME` in it has to be filled in by the shell. */
function quote(text: string): string {
  if (!text.includes(MARK)) return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
  return `"${text.replace(/[\\"$`]/g, "\\$&").replace(MARKED, (_, n: string, at: number, all: string) => (/\w/.test(all[at + n.length + 2] ?? "") ? `\${${n}}` : `$${n}`))}"`;
}

/** The request as a curl command, with `$NAME` where a secret, or a value that is not there, would stand. */
export function writeCurl(r: Req, look: Lookup): string {
  // A secret named in the request goes in as its name, never as itself.
  const safe: Lookup = (name) => { const v = look(name); return v === undefined || v === "" || secretValue(name, v) ? gap(shellName(name)) : v; };
  const hide = <P extends Pair>(p: P): P => (p.lost || carriesSecret(p.name, p.value) ? { ...p, lost: false, value: gap(shellName(p.name)) } : p);
  const taken = takeSignIn(r.url), query = readQuery(r.url), s: SignIn = taken && r.signIn.as === "none" ? { ...r.signIn, as: "basic", user: taken.user } : r.signIn;
  const bare = scrubUrl(taken?.url ?? r.url), url = query.some((q) => carriesSecret(q.name, q.value)) ? writeQuery(bare, query.map(hide)) : bare;
  const built = build({ ...r, url: marks(url), headers: r.headers.map(hide), signIn: NO_SIGN_IN, body: { ...r.body, lost: false, text: scrubText(r.body.text), fields: r.body.fields.map(hide) } }, safe);
  // An address that is not ready to send is written as it stands.
  const wire: Pick<Wire, "method" | "url" | "headers" | "body"> = built.ok ? built.wire : { method: r.method, url: withScheme(url), headers: {} };
  const sign = s.as === "query" ? `${wire.url.includes("?") ? "&" : "?"}${encode(s.name || "key")}=${gap(shellName(s.name || "key"))}` : "";
  const lines = [`curl ${wire.method === "HEAD" ? "--head " : ""}${quote(marks(wire.url) + sign)}`];
  if (wire.method !== "HEAD" && wire.method !== (wire.body ? "POST" : "GET")) lines.push(`-X ${wire.method}`);
  if (s.as === "bearer") lines.push(`-H ${quote(`Authorization: Bearer ${gap("TOKEN")}`)}`);
  else if (s.as === "basic") lines.push(`-u ${quote(`${s.item ? gap("USER") : s.user}:${gap("PASSWORD")}`)}`);
  else if (s.as === "header") lines.push(`-H ${quote(`${s.name || "X-API-Key"}: ${gap(shellName(s.name || "X-API-Key"))}`)}`);
  for (const [k, v] of Object.entries(wire.headers)) lines.push(`-H ${quote(`${k}: ${v}`)}`);
  if (wire.body) lines.push(`--data-raw ${quote(marks(wire.body))}`);
  if (r.options.follow) lines.push("-L");
  if (r.options.ownCertificate) lines.push("-k");
  if (r.options.timeoutMs !== OPTIONS.timeoutMs) lines.push(`--max-time ${Math.round(r.options.timeoutMs / 100) / 10}`);
  return lines.join(" \\\n  ");
}
