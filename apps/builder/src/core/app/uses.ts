// What an html app may use from Mini beyond its own storage and notifications (core/app/permissions.ts derives those two
// from the code). Each of these reaches outside the app, so it needs both halves: the model declares it in the header
// (`"uses"`, or an `@@USES` line with an edit) with a plain reason, and the script really calls it. A declaration without a
// call is dropped; a call without a declaration is a problem the model is asked to fix. Only the ids in `APP_USES` exist
// here: they are the ones the installed page can call with its own token (`POST /api/v1/cap/{capability}/{op}`) and no
// worker. Anything else is refused with words the model can act on.
// Pure: no DOM, no Preact.
import type { CapDraft } from "../types";

/** The capabilities an html app can declare, in the order they are listed everywhere. */
export const APP_USES = ["net.fetch", "host.fs", "model", "activity.read", "shared.data"] as const;
export type UseId = (typeof APP_USES)[number];

/** One declared capability, as kept in the app's header. */
export interface AppUse {
  id: UseId;
  /** The plain sentence the person reads before installing. */
  reason: string;
  /** net.fetch: the exact hosts, lower case, never a wildcard. */
  hosts?: string[];
}

/** Never for an app made here, whatever the request says. */
export const NEVER_USES: readonly string[] = ["vault", "host.desktop", "device.microphone", "host.process", "host.pty"];

/** The one folder host.fs is asked for: the manifest's own placeholder for the person's workspace folder. */
// biome-ignore lint/suspicious/noTemplateCurlyInString: the placeholder is written literally in manifest.json
export const WORKSPACE_ROOT = "${workspace}";

/** Most hosts one app may list. */
export const MAX_HOSTS = 3;
const REASON_MAX = 120;

/** How the script calls each one; the preview and the installed page give the app exactly these. */
export const USE_CALLS: Readonly<Record<UseId, string>> = {
  "net.fetch": "mini.net.fetch",
  "host.fs": "mini.fs",
  model: "mini.model.ask",
  "activity.read": "mini.activity.list",
  "shared.data": "mini.sharedData",
};

const CALLS: ReadonlyArray<readonly [UseId, RegExp]> = [
  ["net.fetch", /(?<![\w$.])mini\s*\.\s*net(?![\w$])/],
  ["host.fs", /(?<![\w$.])mini\s*\.\s*fs(?![\w$])/],
  ["model", /(?<![\w$.])mini\s*\.\s*model(?![\w$])/],
  ["activity.read", /(?<![\w$.])mini\s*\.\s*activity(?![\w$])/],
  ["shared.data", /(?<![\w$.])mini\s*\.\s*sharedData(?![\w$])/],
];

/**
 * What the preview answers when the app calls one of these: the preview never reaches the internet, the person's files,
 * their model, their activity, or live shared data from other apps. The app shows the message where the result would be.
 */
export const PREVIEW_NOTES: Readonly<Record<UseId, string>> = {
  "net.fetch": "The preview does not reach the internet. This part works once the app is added to Mini.",
  "host.fs": "The preview does not read your files. This part works once the app is added to Mini.",
  model: "The preview does not ask your AI model. This part works once the app is added to Mini.",
  "activity.read": "The preview does not read your activity. This part works once the app is added to Mini.",
  "shared.data": "The preview does not read live shared data from other apps. This part works once the app is added to Mini.",
};

/** True when `message` is one of the preview's answers (smoke.ts turns an uncaught one into a fixable problem). */
export const isPreviewNote = (message: string): boolean => Object.values(PREVIEW_NOTES).some((note) => message.includes(note));

/** What the smoke run says when the app let a failed call go uncaught. */
export const UNCAUGHT_MESSAGE =
  "The app does not catch a failed mini call. Put every mini.net, mini.fs, mini.model, mini.activity and mini.sharedData call in try/catch and show the error's message on the page.";

const isUseId = (id: unknown): id is UseId => APP_USES.some((known) => known === id);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".test", ".invalid", ".example"];

/** A host as the model wrote it, without a scheme, path or trailing dot: `HTTPS://Api.Example.com/v1` gives `api.example.com`. */
function bareHost(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
}

/** Why `host` cannot be listed, as a sentence for the model; null when it is an exact public host name. */
export function hostProblem(host: string): string | null {
  if (host.includes("*")) return `net.fetch host "${host}" is a wildcard. List the exact host, like "api.example.com".`;
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const isIp = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(name) || name.includes(":");
  if (name === "localhost" || isIp || PRIVATE_SUFFIXES.some((s) => name.endsWith(s)) || !name.includes(".")) {
    return `net.fetch host "${host}" is on this computer or a private network, which an app made here cannot reach. List a public site by name.`;
  }
  if (host !== name || !HOST_RE.test(name)) return `net.fetch host "${host}" is not a host name. Write only the name, like "api.example.com".`;
  return null;
}

/** Things every app has without asking. A model that lists one is being careful, not asking for more. */
const FREE_USES: readonly string[] = ["storage.kv", "storage", "localStorage", "notify", "inbox"];

export interface ParsedUses {
  uses: AppUse[];
  /** One sentence per declaration that was refused. Each becomes a problem the model is asked to fix. */
  problems: string[];
}

/** Reads a `"uses"` list from a header (or an `@@USES` line). Whatever is valid is kept; the rest is explained. */
export function parseUses(raw: unknown): ParsedUses {
  const uses: AppUse[] = [];
  const problems: string[] = [];
  if (raw === undefined || raw === null) return { uses, problems };
  if (!Array.isArray(raw)) return { uses, problems: ['"uses" must be a list like [{"id":"net.fetch","hosts":["api.example.com"],"reason":"…"}].'] };
  for (const entry of raw) {
    const id = isRecord(entry) ? entry.id : entry;
    // Storage, notifications and the inbox come from the code alone, so naming them here changes nothing.
    if (typeof id === "string" && FREE_USES.includes(id)) continue;
    if (typeof id === "string" && NEVER_USES.includes(id)) {
      problems.push(`An app made here can never use ${id}. Remove it from "uses" and build the nearest thing without it.`);
      continue;
    }
    if (!isUseId(id)) {
      problems.push(`${JSON.stringify(id)} is not something an app made here can use. "uses" takes only: ${APP_USES.join(", ")}. Remove it and build the nearest thing without it.`);
      continue;
    }
    const reason = isRecord(entry) && typeof entry.reason === "string" ? cap(entry.reason.trim().replace(/\s+/g, " "), REASON_MAX) : "";
    if (!reason) {
      problems.push(`Give ${id} a plain "reason" in "uses": one short sentence the person reads before installing.`);
      continue;
    }
    const use: AppUse = { id, reason };
    if (id === "net.fetch") {
      const listed = isRecord(entry) && Array.isArray(entry.hosts) ? entry.hosts.filter((h): h is string => typeof h === "string") : [];
      const hosts: string[] = [];
      let bad = false;
      for (const host of listed.map(bareHost)) {
        const problem = hostProblem(host);
        if (problem) {
          problems.push(problem);
          bad = true;
        } else if (!hosts.includes(host)) hosts.push(host);
      }
      if (hosts.length > MAX_HOSTS) {
        problems.push(`net.fetch lists ${hosts.length} hosts. An app made here may list at most ${MAX_HOSTS}; keep the ones it really calls.`);
        hosts.length = MAX_HOSTS;
      }
      if (hosts.length === 0) {
        if (!bad) problems.push('net.fetch needs "hosts": the exact host the app calls, like ["api.example.com"].');
        continue;
      }
      use.hosts = hosts;
    }
    const earlier = uses.find((u) => u.id === id);
    if (!earlier) uses.push(use);
    else if (use.hosts) earlier.hosts = [...new Set([...(earlier.hosts ?? []), ...use.hosts])].slice(0, MAX_HOSTS);
  }
  uses.sort((a, b) => APP_USES.indexOf(a.id) - APP_USES.indexOf(b.id));
  return { uses, problems };
}

/** Uses from storage that may be old or damaged: only what is valid survives. */
export const reviveUses = (raw: unknown): AppUse[] => parseUses(raw).uses;

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE_RE = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const JS_TYPES = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript", "application/ecmascript"]);

function scriptText(html: string): string {
  const bodies: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const t = TYPE_RE.exec(m[1] ?? "");
    const type = (t?.[1] ?? t?.[2] ?? t?.[3] ?? "").trim().toLowerCase();
    if (JS_TYPES.has(type)) bodies.push(m[2] ?? "");
  }
  return bodies.join("\n");
}

/** The ids the page's script calls, in `APP_USES` order. */
export function calledUses(html: string): UseId[] {
  const script = scriptText(html);
  return CALLS.filter(([, call]) => call.test(script)).map(([id]) => id);
}

/** What the app really gets: declared and called. */
export function effectiveUses(html: string, declared: readonly AppUse[] | undefined): AppUse[] {
  const called = calledUses(html);
  return (declared ?? []).filter((use) => called.includes(use.id));
}

/** An address written inside `mini.open(` is opened by the person, not called (links.ts). */
const OPENED_RE = /(?<![\w$.])mini\s*\.\s*open\s*\(\s*(["'`])[^"'`]*\1/g;
const URL_HOST_RE = /https?:\/\/([^/"'`\s?#\\$<>)]+)/gi;
/** Hosts that appear in every page as a namespace, never as a call. */
const NAMESPACE_HOSTS = new Set(["www.w3.org"]);

/** One thing wrong between what the app declares and what its script does. */
export interface UseProblem {
  code: "app.uses";
  message: string;
}

/**
 * The problems that start a repair: refused declarations (`refused`, from `parseUses`), a call that is not declared, and an
 * address in the script whose host is not one net.fetch lists.
 */
export function checkUses(html: string, declared: readonly AppUse[] | undefined, refused: readonly string[] = []): UseProblem[] {
  const out: UseProblem[] = refused.map((message) => ({ code: "app.uses", message }));
  const uses = declared ?? [];
  const called = calledUses(html);
  for (const id of called) {
    if (uses.some((use) => use.id === id)) continue;
    const entry = id === "net.fetch" ? '{"id":"net.fetch","hosts":["<the exact host>"],"reason":"<why, in plain words>"}' : `{"id":"${id}","reason":"<why, in plain words>"}`;
    out.push({
      code: "app.uses",
      message: `The app calls ${USE_CALLS[id]} but does not declare ${id}. Add ${entry} to "uses" in the header (with an edit: one line "@@USES [ … ]" holding the whole list), or remove the call.`,
    });
  }
  const net = uses.find((use) => use.id === "net.fetch");
  if (net && called.includes("net.fetch")) {
    const hosts = net.hosts ?? [];
    const seen = new Set<string>();
    for (const m of scriptText(html).replace(OPENED_RE, "").matchAll(URL_HOST_RE)) {
      const host = (m[1] ?? "").toLowerCase().replace(/^[^@]*@/, "");
      if (NAMESPACE_HOSTS.has(host) || hosts.includes(host) || seen.has(host)) continue;
      seen.add(host);
      out.push({ code: "app.uses", message: `The app names ${host}, but net.fetch lists only ${hosts.join(", ")}. Call a listed host, or list this exact host in "uses".` });
    }
  }
  return out;
}

/** The declared uses as the capability requests of the app's manifest, each with its reason. */
export function usesCapabilities(uses: readonly AppUse[]): CapDraft[] {
  return uses.map((use): CapDraft => {
    if (use.id === "net.fetch") return { id: use.id, reason: use.reason, hosts: [...(use.hosts ?? [])] };
    // Read only, and only the workspace folder: an app made here never asks for more of the disk.
    if (use.id === "host.fs") return { id: use.id, reason: use.reason, roots: [WORKSPACE_ROOT], mode: "r" };
    return { id: use.id, reason: use.reason };
  });
}

/**
 * The ids a change adds over `prev`: a capability the app did not have, or net.fetch with a host it did not list. These
 * are what the person is asked about before the change is kept.
 */
export function addedUses(next: readonly AppUse[], prev: readonly AppUse[] | undefined): UseId[] {
  return next
    .filter((use) => {
      const had = (prev ?? []).find((p) => p.id === use.id);
      return !had || (use.hosts ?? []).some((host) => !(had.hosts ?? []).includes(host));
    })
    .map((use) => use.id);
}

/** At most `max` characters, never splitting a surrogate pair. */
function cap(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("").trimEnd();
}
