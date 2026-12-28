// The internet and the person's AI model for a generated html app (docs/design/builder-app-capabilities.md):
//
//   await mini.fetch("https://api.example.com/path", { method, headers, body })   -> `net.fetch`
//   await mini.ask("question", { system })                                         -> `model`
//
// Three things live here, so the shared engine files only carry one-line hooks:
//   * what the code may reach: `fetchSites` reads the sites out of the script (only an https address written as a
//     literal inside the `mini.fetch(` call counts) and `fetchProblems` is the check that says so to the model;
//   * who is asked: `approvalAsks` lists what the person must allow before a turn is kept, one entry per new site;
//   * the calls themselves: `bootReach`, serialised with `toString()` into every app page next to `bootRuntime`.
//
// Where the boundary is. A generated script runs in the app's own realm, so nothing in `bootReach` can be a security
// boundary against it: its checks (the site list, sizes, rates) are defence in depth and a clear error for a sloppy
// script. The real boundaries are (1) the manifest: `net.fetch` carries exactly the sites `fetchSites` derived, never a
// wildcard, an address in numbers or a local name, and `model` is there only when the script calls `mini.ask`; (2) the
// host, which checks the declared sites again on every request and every redirect hop, injects model keys itself and
// never hands them to the app (crates/mini-caps/src/net.rs, model/mod.rs); and (3) the person: neither capability is
// auto-granted, so Builder asks before the turn is kept and Mini's install review asks again from the manifest.
// Pure outside `bootReach`: no DOM, no Preact.
import type { EngineModel } from "./engine";
import type { AppPermission } from "./format";
import { PLATFORM } from "./platform";

/** Most sites one app may name. More than a handful is a sign the model is guessing addresses. */
export const MAX_SITES = 6;
/** The largest request body `mini.fetch` sends, in characters. */
export const FETCH_BODY_MAX = 256 * 1024;
/** The largest answer `mini.fetch` hands the app, in characters. The host itself stops at 10 MB. */
export const FETCH_ANSWER_MAX = 2 * 1024 * 1024;
/** Most `mini.fetch` calls an app may start in one minute. */
export const FETCH_PER_MINUTE = 60;
/** The longest question (and the longest `system` text) `mini.ask` sends, in characters. */
export const ASK_PROMPT_MAX = 12_000;
export const ASK_SYSTEM_MAX = 4_000;
/** The most tokens one `mini.ask` answer may take. */
export const ASK_MAX_TOKENS = 1024;
/** Most `mini.ask` calls an app may start in one minute, and at once. */
export const ASK_PER_MINUTE = 20;
export const ASK_AT_ONCE = 2;
/** In the preview a question goes to Builder's own model: the most one loaded preview may ask, and how long it waits. */
export const PREVIEW_ASKS = 20;
export const PREVIEW_ASK_TOKENS = 600;
export const PREVIEW_ASK_WAIT_MS = 90_000;

/** What a call says in the preview, where there is no host to reach. The app is expected to catch it and show it. */
export const PREVIEW_FETCH_MESSAGE = "Live data shows once the app is added to Mini. This preview cannot reach the internet.";
export const PREVIEW_SAMPLE_NOTE = "Sample data. The real data shows once the app is in your Mini.";
export const PREVIEW_ASK_MESSAGE = "The AI answers once the app is added to Mini. This preview cannot ask it.";
/**
 * What a call says in the smoke run, which is offline and the same every time: every `mini.fetch` and `mini.ask` fails. An
 * app that catches the failure passes; one that does not gets these words back as its problem, so they are written for
 * the model.
 */
export const SMOKE_FETCH_MESSAGE = "A mini.fetch call failed and nothing caught it. Wrap every mini.fetch in try/catch and show the person a plain message when it fails.";
export const SMOKE_ASK_MESSAGE = "A mini.ask call failed and nothing caught it. Wrap every mini.ask in try/catch and show the person a plain message when it fails.";
/** What the same calls say in the look at a slow site (clear.ts): the words of `bootReach` for a person without a connection. */
export const SLOW_FETCH_MESSAGE = "You are not connected to the internet. Connect, then try again.";
export const SLOW_ASK_MESSAGE = SLOW_FETCH_MESSAGE;

// ---------------------------------------------------------------------------------------------- sites the code names

/** `mini.fetch(` as a call. A bare `mini.fetch` (an `if (mini.fetch)` guard) is not one. */
const FETCH_CALL_RE = /(?<![\w$.])mini\s*\.\s*fetch\s*\(\s*/g;
/**
 * The start of a first argument that names its site: a quote, `https://`, the site, and then the end of the site (a path,
 * a query, or the closing quote). A template literal counts only while the site is plain text, so `https://${x}` and
 * `https://api.example.com${x}` (which `x = ".evil.com"` would turn into another site) do not.
 */
const LITERAL_URL_RE = /(["'`])https:\/\/([A-Za-z0-9.-]+)(?=[/?#]|\1)/y;
/** Names that never leave the computer or the local network, whatever they resolve to. The host refuses most of them too. */
const LOCAL_ENDINGS = ["localhost", "local", "internal", "lan", "home", "corp", "intranet", "arpa", "test", "invalid", "example", "onion"];

/** A public site name: lower case, at least two labels, a top-level name in letters (so never an address in numbers). */
export function isPublicSite(host: string): boolean {
  if (host.length > 253 || host !== host.toLowerCase()) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  if (!labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return false;
  const top = labels[labels.length - 1];
  return /^[a-z]{2,}$/.test(top) && !LOCAL_ENDINGS.includes(top);
}

export interface FetchUse {
  /** The sites the script names, lower case, in the order it first names them. */
  sites: string[];
  /** Offsets in the script of `mini.fetch(` calls whose address is not a literal https address of a public site. */
  unclear: number[];
}

/** Reads every `mini.fetch(` call of a script (the page's runnable script text, not the whole html). */
export function fetchUse(script: string): FetchUse {
  const sites: string[] = [];
  const unclear: number[] = [];
  for (const call of script.matchAll(FETCH_CALL_RE)) {
    LITERAL_URL_RE.lastIndex = call.index + call[0].length;
    const site = LITERAL_URL_RE.exec(script)?.[2]?.toLowerCase();
    if (site && isPublicSite(site)) {
      if (!sites.includes(site)) sites.push(site);
    } else unclear.push(call.index);
  }
  return { sites, unclear };
}

/** What the fetch check says. Written for the model: each one names the fix. */
export const FETCH_MESSAGES = {
  unclear:
    'mini.fetch needs the full address written inside the call, starting with the site in plain text: await mini.fetch("https://api.example.com/path?q=" + encodeURIComponent(q)). No variable for the site, https only, a site name and not a number address.',
  many: `The app reaches more than ${MAX_SITES} websites. Keep to the few it really needs.`,
} as const;

/** A problem of the fetch check: `at` is an offset in the script it was given, absent when it is about the whole app. */
export interface FetchProblem {
  at?: number;
  message: string;
}

/** The fetch check (check.ts runs it on each script body): an address the person could not be told about, or too many sites. */
export function fetchProblems(script: string): FetchProblem[] {
  const use = fetchUse(script);
  const found: FetchProblem[] = use.unclear.map((at) => ({ at, message: FETCH_MESSAGES.unclear }));
  if (use.sites.length > MAX_SITES) found.push({ message: FETCH_MESSAGES.many });
  return found;
}

// ---------------------------------------------------------------------------------------------- what the person is asked

/**
 * One thing the person is asked to allow before a turn is kept: a capability, or one website (`net.fetch:<site>`). The
 * site form is only ever a question; the stored permission and the manifest say `net.fetch` with the list of sites.
 */
export type AppAsk = AppPermission | `net.fetch:${string}`;

/** The capabilities Mini grants without asking (the contract's AUTO_GRANTED, pinned per row of the platform table). */
const QUIET: readonly string[] = PLATFORM.filter((c) => c.autoGranted).map((c) => c.id);

/**
 * What to ask before keeping a turn. A change to an app asks about everything it adds, as before. A new app asks only
 * about what Mini itself would ask about (the internet, the AI model): saving and notifications are granted without a
 * question. A website is asked about by name, the first time and each time a new one appears.
 */
export function approvalAsks(caps: { added: readonly AppPermission[]; addedSites: readonly string[] }, isEdit: boolean): AppAsk[] {
  const asks: AppAsk[] = [];
  for (const id of caps.added) {
    if (id === "net.fetch") continue;
    if (isEdit || !QUIET.includes(id)) asks.push(id);
  }
  for (const site of caps.addedSites) asks.push(`net.fetch:${site}`);
  return asks;
}

/** "get information from api.example.com and wttr.in over the internet": the plain words for one or more asks. */
export function askWords(asks: readonly string[]): string[] {
  const sites = asks.filter((a) => a.startsWith("net.fetch:")).map((a) => a.slice("net.fetch:".length));
  const out: string[] = [];
  let net = false;
  for (const ask of asks) {
    if (ask === "net.fetch" || ask.startsWith("net.fetch:")) {
      if (net) continue;
      net = true;
      out.push(sites.length ? `send and receive information with ${listWords(sites)} over the internet` : "send and receive information over the internet");
    } else if (ask === "model") out.push("use your AI model to answer questions, which can use up some of your AI allowance");
  }
  return out;
}

/** The reason an html app's manifest gives for a capability of this file, in the person's terms. Others: undefined. */
export function reachReason(id: string, sites: readonly string[]): string | undefined {
  if (id === "net.fetch") return sites.length ? `Get and send information with ${listWords(sites)}.` : "Get and send information over the internet.";
  if (id === "model") return "Answer your questions with your AI model.";
  return undefined;
}

/** Whether `askWords` has words for this ask. Others keep the shared install-review sentence. */
export const isReachAsk = (ask: string): boolean => ask === "model" || ask === "net.fetch" || ask.startsWith("net.fetch:");

const listWords = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

// ---------------------------------------------------------------------------------------------- the calls, in the page

/** What the page's runtime is told about this app (runtime.ts `kv(host, { reach })`). */
export interface ReachOptions {
  /** The sites `mini.fetch` may reach: the ones `fetchUse` derived, the same list the manifest declares. Empty: no `mini.fetch`. */
  sites: readonly string[];
  /** The script calls `mini.ask`. False: no `mini.ask`. */
  ask: boolean;
  /** True in an installed app, where the host answers. False in the preview and the smoke run, which have no host. */
  live: boolean;
  /** What a call rejects with when `live` is false. */
  away?: { fetch: string; ask: string };
  /** The preview's own way to answer a question (through Builder's model). Absent: `away.ask`. */
  askVia?: (prompt: string, system: string) => Promise<string>;
  /** Builder's look at a slow site (clear.ts): every call waits for this first. Never in an installed app. */
  hold?: () => Promise<void>;
  /** The preview's sample answer for an address (samples.ts), as text. Never given to an installed app. */
  sample?: (address: string) => string | undefined;
}

interface ReachConfig {
  bodyMax: number;
  answerMax: number;
  fetchPerMinute: number;
  promptMax: number;
  systemMax: number;
  askTokens: number;
  askPerMinute: number;
  askAtOnce: number;
}

type ReachHost = { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> };

/** The source the generated page runs after `appBootSource()`'s runtime and before the model's script. */
export function reachBootSource(): string {
  const config: ReachConfig = {
    bodyMax: FETCH_BODY_MAX,
    answerMax: FETCH_ANSWER_MAX,
    fetchPerMinute: FETCH_PER_MINUTE,
    promptMax: ASK_PROMPT_MAX,
    systemMax: ASK_SYSTEM_MAX,
    askTokens: ASK_MAX_TOKENS,
    askPerMinute: ASK_PER_MINUTE,
    askAtOnce: ASK_AT_ONCE,
  };
  return `(${bootReach.toString()})(window,${JSON.stringify(config)});`;
}

/**
 * Defines `window.__mbReach(host, reach)`, which gives the `fetch` and `ask` of the app's `mini`. Serialised with
 * `toString()`, so it references nothing outside its own body. Everything it needs from the page (`URL`, `atob`,
 * `TextDecoder`) is taken now, before the app's script can replace it.
 */
function bootReach(win: Window & { __mbReach?: unknown }, config: ReachConfig) {
  if (win.__mbReach) return;
  const g = win as unknown as typeof globalThis;
  const Url = g.URL || URL;
  const decode = g.atob ? g.atob.bind(g) : atob;
  const Decoder = g.TextDecoder || TextDecoder;
  const now = () => Date.now();
  /**
   * What went wrong on the way, in words an app can show as they are. The host's own words name addresses, engines and seconds; they
   * stay on the error as `cause`, with its code. What the host says about anything else is passed on.
   */
  const plain = (thrown: unknown, site: string): unknown => {
    const said = String((thrown as { message?: unknown } | null)?.message ?? thrown);
    const from = (thrown && typeof thrown === "object" ? thrown : {}) as { status?: unknown; code?: unknown; detail?: unknown };
    const away = win.navigator?.onLine === false;
    const who = site || "The AI model";
    let words = "";
    if (/^no model provider is set up/i.test(said)) words = "No AI model is connected yet. Connect one in Mini's Settings, under Agent and then Models.";
    else if (away) words = "You are not connected to the internet. Connect, then try again.";
    else if (/did not answer within|timed? ?out/i.test(said)) words = `${who} is taking too long to answer. Try again in a moment.`;
    else if (/^could not reach\b|failed to fetch|networkerror|load failed/i.test(said)) words = site ? `Could not reach ${site}. Check your internet connection, then try again.` : "Could not reach the AI model. Check your internet connection, then try again.";
    if (!words) return thrown;
    return Object.assign(new Error(words), { cause: said, ...(from.status === undefined ? {} : { status: from.status }), ...(from.code === undefined ? {} : { code: from.code }), ...(from.detail === undefined ? {} : { detail: from.detail }) });
  };
  const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];

  // At most `max` starts in any minute.
  const limiter = (max: number) => {
    const starts: number[] = [];
    return () => {
      const t = now();
      while (starts.length && t - starts[0] >= 60_000) starts.shift();
      if (starts.length >= max) return false;
      starts.push(t);
      return true;
    };
  };

  const reach = (host: ReachHost | null, opts: ReachOptions | undefined) => {
    const out: { fetch?: unknown; ask?: unknown } = {};
    if (!opts) return out;
    const sites = Array.isArray(opts.sites) ? opts.sites.map((s) => String(s).toLowerCase()) : [];
    const away = opts.away ?? { fetch: "Open this app inside Mini to reach the internet.", ask: "Open this app inside Mini to use the AI model." };

    if (sites.length > 0) {
      const mayFetch = limiter(config.fetchPerMinute);
      out.fetch = async (address: unknown, init?: { method?: unknown; headers?: unknown; body?: unknown } | null) => {
        let url: URL;
        try {
          url = new Url(String(address));
        } catch {
          throw new Error("mini.fetch needs a full address that starts with https://.");
        }
        // The same rule the manifest was written by: https, the default port, no sign-in in the address, a site on the list.
        // The host checks the list again, and every redirect hop, so this is the early, clear refusal and not the fence.
        if (url.protocol !== "https:" || url.username || url.password || url.port || !sites.includes(url.hostname.toLowerCase())) {
          throw new Error(`This app may not reach ${url.hostname || "that address"}.`);
        }
        if (opts.hold) await opts.hold();
        if (!opts.live || !host) {
          const sample = opts.live ? undefined : opts.sample?.(url.href);
          if (sample === undefined) throw new Error(away.fetch);
          return Object.freeze({ ok: true, status: 200, url: url.href, headers: Object.freeze({ get: () => null }), text: async () => sample, json: async () => JSON.parse(sample) as unknown });
        }
        const method = String(init?.method ?? "GET").toUpperCase();
        if (!METHODS.includes(method)) throw new Error(`mini.fetch cannot use the method ${method}.`);
        const headers: Record<string, string> = {};
        if (init?.headers && typeof init.headers === "object") {
          for (const [k, v] of Object.entries(init.headers as Record<string, unknown>).slice(0, 32)) {
            if (typeof v === "string" || typeof v === "number") headers[k] = String(v);
          }
        }
        let body: string | undefined;
        if (init?.body !== undefined && init.body !== null) {
          if (typeof init.body === "string") body = init.body;
          else {
            body = JSON.stringify(init.body);
            if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
          }
          if (body.length > config.bodyMax) throw new Error("mini.fetch cannot send that much at once.");
        }
        if (!mayFetch()) throw new Error("The app asked the internet too often. Wait a minute and try again.");
        const res = (await host.cap("net.fetch", "request", { method, url: url.href, headers, ...(body === undefined ? {} : { body }) }).catch((e: unknown) => { throw plain(e, url.hostname); })) as {
          status?: unknown;
          headers?: unknown;
          body?: unknown;
          bodyBase64?: unknown;
        } | null;
        const status = typeof res?.status === "number" ? res.status : 0;
        let text = "";
        if (typeof res?.body === "string") text = res.body;
        else if (typeof res?.bodyBase64 === "string") {
          if (res.bodyBase64.length > config.answerMax * 2) throw new Error("The answer was too large for the app to read.");
          const raw = decode(res.bodyBase64);
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
          text = new Decoder().decode(bytes);
        }
        if (text.length > config.answerMax) throw new Error("The answer was too large for the app to read.");
        const got: Record<string, string> = {};
        if (res?.headers && typeof res.headers === "object") {
          for (const [k, v] of Object.entries(res.headers as Record<string, unknown>)) if (typeof v === "string") got[k.toLowerCase()] = v;
        }
        return Object.freeze({
          ok: status >= 200 && status < 300,
          status,
          url: url.href,
          headers: Object.freeze({ get: (name: unknown) => got[String(name).toLowerCase()] ?? null }),
          text: async () => text,
          json: async () => JSON.parse(text) as unknown,
        });
      };
    }

    if (opts.ask) {
      const mayAsk = limiter(config.askPerMinute);
      let open = 0;
      out.ask = async (question: unknown, more?: { system?: unknown; maxTokens?: unknown } | null) => {
        const prompt = typeof question === "string" ? question.trim() : "";
        if (!prompt) throw new Error("mini.ask needs a question in words.");
        if (prompt.length > config.promptMax) throw new Error("That is too much text to ask the AI model at once.");
        const system = typeof more?.system === "string" ? more.system.trim() : "";
        if (system.length > config.systemMax) throw new Error("The instructions for the AI model are too long.");
        if (opts.hold) await opts.hold();
        const via = opts.askVia;
        if (!via && (!opts.live || !host)) throw new Error(away.ask);
        if (open >= config.askAtOnce) throw new Error("The AI model is still answering. Wait for it to finish.");
        if (!mayAsk()) throw new Error("The app asked the AI model too often. Wait a minute and try again.");
        open += 1;
        try {
          if (via) return String(await via(prompt, system));
          const res = (await (host as ReachHost).cap("model", "complete", {
            ...(system ? { system } : {}),
            messages: [{ role: "user", content: prompt }],
            maxTokens: typeof more?.maxTokens === "number" && more.maxTokens >= 1 ? Math.min(Math.floor(more.maxTokens), config.askTokens) : config.askTokens,
            stream: false,
          }).catch((e: unknown) => { throw plain(e, ""); })) as { text?: unknown } | null;
          const text = typeof res?.text === "string" ? res.text.trim() : "";
          if (!text) throw new Error("The AI model gave no answer. Try again.");
          return text;
        } finally {
          open -= 1;
        }
      };
    }
    return out;
  };

  Object.defineProperty(win, "__mbReach", { value: reach, configurable: false, writable: false });
}

// ---------------------------------------------------------------------------------------------- the preview's side

/** What the preview frame is told (preview.ts `buildAppDoc`). `ask` is true when Builder will answer questions itself. */
export interface PreviewReachConfig {
  channel: string;
  sites: readonly string[];
  ask: boolean;
  /** Builder answers `mini.ask` over the preview channel. False (and in the smoke run): the call rejects with `away.ask`. */
  answers: boolean;
  away: { fetch: string; ask: string };
  waitMs: number;
  /** Sample answers (samples.ts), for addresses and other apps' actions. */
  samples?: ReadonlyArray<{ of: string; body: string }>;
  /** Every call waits until the look at a slow site lets it go (clear.ts): what waits is in `__miniHeld` on the window. */
  hold?: boolean;
  /** What the page says once it has used one; empty in the smoke run, where nobody reads it. */
  sampleNote?: string;
}

/**
 * Serialised into an html app's preview: the `reach` options for the in-frame runtime. `mini.fetch` never reaches a site there
 * (the preview's CSP has no network, and Builder holds no `net.fetch` to lend): it answers with the app's own sample
 * (samples.ts) and says so on the page, or rejects. `sampleUse` does the same for `mini.use` (runtime.ts `memory`). `mini.ask` goes to the parent as an
 * `ask` message on the preview channel when Builder answers them, and the reply comes back as an `ask-result` command.
 * The channel name is readable by the app's own script, so the parent treats every `ask` as coming from the app and
 * bounds it there (ui/usePreview.ts, `previewAsker`).
 */
export function previewReach(win: Window, cfg: PreviewReachConfig): ReachOptions & { sampleUse(action: string): string | undefined } {
  let noted = false;
  const note = () => {
    if (noted || !cfg.sampleNote || !win.document.body) return;
    noted = true;
    const el = win.document.createElement("div");
    el.setAttribute("role", "status");
    el.setAttribute("data-mini-sample-note", "");
    el.textContent = cfg.sampleNote;
    // style-ok: drawn inside the person's own app, whose page has the app kit's variables and none of Mini's tokens
    el.style.cssText = "position:fixed;inset-inline-end:12px;bottom:12px;z-index:60;max-width:calc(100vw - 24px);padding:4px 10px;border:1px solid var(--border);border-radius:999px;background:var(--card);color:var(--muted);font-size:calc(12px*var(--text-scale,1));pointer-events:none";
    win.document.body.append(el);
  };
  const samples = [...(cfg.samples ?? [])].sort((a, b) => b.of.length - a.of.length);
  const sample = (address: string) => {
    const at = address.replace(/[?#].*$/, "").replace(/\/$/, "");
    // The address itself, or one below it: `/v1/latest` also answers for `/v1/latest/EUR`.
    const hit = samples.find((s) => { const of = s.of.replace(/\/$/, ""); return at === of || at.startsWith(`${of}/`); });
    if (hit) note();
    return hit?.body;
  };
  const sampleUse = (action: string) => {
    const hit = samples.find((s) => s.of === action);
    if (hit) note();
    return hit?.body;
  };
  const waiting = new Map<number, { done(text: string): void; fail(e: Error): void }>();
  let next = 0;
  if (cfg.ask && cfg.answers) {
    win.addEventListener("message", (e) => {
      const d = e.data;
      if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "ask-result") return;
      const w = waiting.get(d.id);
      if (!w) return;
      waiting.delete(d.id);
      if (typeof d.text === "string") w.done(d.text);
      else w.fail(new Error(typeof d.error === "string" && d.error ? d.error : "The AI model could not answer."));
    });
  }
  const askVia = (prompt: string, system: string) =>
    new Promise<string>((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error("The AI model took too long to answer."));
      }, cfg.waitMs);
      waiting.set(id, {
        done: (text) => { clearTimeout(timer); resolve(text); },
        fail: (err) => { clearTimeout(timer); reject(err); },
      });
      try {
        win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify({ type: "ask", id, prompt, system }) }, "*");
      } catch {
        waiting.delete(id);
        clearTimeout(timer);
        reject(new Error("The AI model could not answer."));
      }
    });
  const held: Array<() => void> = [];
  if (cfg.hold) Object.defineProperty(win, "__miniHeld", { value: held });
  const hold = () => new Promise<void>((done) => { held.push(done); });
  return { sites: cfg.sites, ask: cfg.ask, live: false, away: cfg.away, sample, sampleUse, ...(cfg.ask && cfg.answers ? { askVia } : {}), ...(cfg.hold ? { hold } : {}) };
}

/** One question from a preview, as the parent reads it. Null when the message is not a well-formed question. */
export function readPreviewAsk(event: Record<string, unknown>): { id: number; prompt: string; system: string } | null {
  if (event.type !== "ask" || typeof event.id !== "number" || !Number.isInteger(event.id)) return null;
  if (typeof event.prompt !== "string" || !event.prompt.trim() || event.prompt.length > ASK_PROMPT_MAX) return null;
  const system = typeof event.system === "string" ? event.system : "";
  if (system.length > ASK_SYSTEM_MAX) return null;
  return { id: event.id, prompt: event.prompt, system };
}

/** Answers one question with Builder's model. Rejects with words a person can read. */
export type PreviewAnswer = (prompt: string, system: string, signal: AbortSignal) => Promise<string>;

/**
 * The parent's side of a preview's questions: at most `PREVIEW_ASKS` per loaded preview and one at a time, each answered
 * by `answer` and sent back with `reply`. `dispose` (the preview reloaded or closed) stops the one in flight. The frame's
 * script is not trusted: a message that is not a well-formed question is dropped, and one over the bounds gets a refusal.
 */
export function previewAsker(answer: PreviewAnswer, reply: (body: { id: number; text?: string; error?: string }) => void) {
  let asked = 0;
  let busy = false;
  const ctl = new AbortController();
  return {
    onEvent(event: Record<string, unknown>): void {
      const ask = readPreviewAsk(event);
      if (!ask || ctl.signal.aborted) return;
      if (busy) {
        reply({ id: ask.id, error: "The AI model is still answering. Wait for it to finish." });
        return;
      }
      if (asked >= PREVIEW_ASKS) {
        reply({ id: ask.id, error: "This preview has asked the AI model enough for now. Reload it to ask again." });
        return;
      }
      asked += 1;
      busy = true;
      answer(ask.prompt, ask.system, ctl.signal)
        .then(
          (text) => ({ id: ask.id, text: String(text).slice(0, 20_000) }),
          (e: unknown) => ({ id: ask.id, error: (e instanceof Error && e.message.trim()) || "The AI model could not answer." }),
        )
        .then((body) => {
          busy = false;
          if (!ctl.signal.aborted) reply(body);
        });
    },
    dispose(): void {
      ctl.abort();
    },
  };
}

/**
 * A `PreviewAnswer` over Builder's own model (the `model` capability in Builder's manifest): one bounded, non-thinking
 * request per question. The preview's app never sees the model, the keys or anything but the answer's text.
 */
export function previewAnswerWith(complete: EngineModel): PreviewAnswer {
  return async (prompt, system, signal) => {
    let text = "";
    const messages = [...(system ? [{ role: "system" as const, content: system }] : []), { role: "user" as const, content: prompt }];
    for await (const chunk of complete(messages, { maxTokens: PREVIEW_ASK_TOKENS, signal, temperature: 0.4, thinking: "off" })) {
      if (chunk.type === "error") throw new Error(chunk.error?.message ?? chunk.message ?? "The AI model could not answer.");
      if (chunk.type === "text") text += chunk.text;
    }
    if (!text.trim()) throw new Error("The AI model gave no answer. Try again.");
    return text.trim();
  };
}
