// `mini.records("customer")`: the records of one kind that other apps made with Mini keep, live, whoever made those apps
// (docs/design/made-app-records.md). It stands on `shared.data` (sharedData.ts): the host finds the apps by the kinds this app's
// manifest names, asks the person about each app before anything is read, and gives the rows as they change. What is added here is what
// every such app would otherwise write for itself: finding, letting the person choose, putting several apps' records in one list, and
// saying in plain words what is the matter when an app is missing or said no to.
//
//   const customers = mini.records("customer");
//   customers.watch(function (rows, info) { … });     // rows of every app the person chose; info.state and info.says for when there are none
//   button.onclick = function () { customers.choose(); };
//
// Pure: no DOM at module level. The boot functions are serialised with `toString()`, so none may reference anything outside its body.
import type { RepairProblem } from "./prompt";
import { kindOf, kindWords } from "./recordKinds";
import { tablesOf } from "./records";
import { linkedKinds } from "./sharedRecordLinks";
import { type SharedBootHost, runnableScripts, sharedDataCalls, stripComments } from "./sharedData";

/** `mini.records` as a call or feature check. */
const RECORDS_USE = /(?<![\w$.])mini\s*\.\s*records(?![\w$])/;
const RECORDS_CALL = /(?<![\w$.])mini\s*\.\s*records\s*\(\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)'|`([^`$\\\n]*)`)?/g;
/** The kinds one app may look for; the host's own limit (mini_contract::shared_data::KINDS_MAX). */
export const KINDS_MAX = 12;
/** Where the person's choice of apps is kept, by kind, in this app's own storage. */
export const CHOICE_PREFIX = "records/v1/";
export const RECORDS_REASON = "Use records your other apps keep. Mini asks you about each app.";

/** What a page asks for with `mini.records("…")`: each word it uses and the kind that is. `loose`: a call with no plain word in it. */
export function usedRecordKinds(html: string): { kinds: string[]; words: Record<string, string>; loose: boolean } {
  const words: Record<string, string> = {};
  let loose = false;
  if (html.includes("records")) {
    for (const m of stripComments(runnableScripts(html)).matchAll(RECORDS_CALL)) {
      const said = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      const kind = kindOf(said);
      if (kind) words[said] = kind;
      else loose = true;
    }
  }
  // A field that holds a record of another app looks for its kind too (sharedRecordLinks.ts).
  for (const kind of linkedKinds(tablesOf(html))) words[kind] = kind;
  return { kinds: [...new Set(Object.values(words))].sort(), words, loose };
}

export const usesRecords = (html: string): boolean => (html.includes("records") && RECORDS_USE.test(stripComments(runnableScripts(html)))) || linkedKinds(tablesOf(html)).length > 0;

export function recordKindProblems(html: string): RepairProblem[] {
  if (!usesRecords(html)) return [];
  const used = usedRecordKinds(html);
  const out: RepairProblem[] = [];
  if (used.loose || used.kinds.length === 0) out.push({ code: "app.records", message: 'Name the kind of record as plain quoted text where it is used: mini.records("customer"). It goes in the app\'s permissions, so it cannot be worked out while the app runs.' });
  if (used.kinds.length > KINDS_MAX) out.push({ code: "app.records", message: `An app can use at most ${KINDS_MAX} kinds of record from other apps.` });
  return out;
}

/** Puts the kinds a page looks for among its capabilities: in its `shared.data` entry when there is one, else in a new one. */
export function withRecordKinds(caps: Record<string, unknown>[], html: string): void {
  const { kinds } = usesRecords(html) ? usedRecordKinds(html) : { kinds: [] };
  if (kinds.length === 0) return;
  // The person's choice of apps is kept in its own storage, also for an app that saves nothing itself.
  if (!caps.some((c) => c.id === "storage.kv")) caps.unshift({ id: "storage.kv", reason: "Keep your choice of apps it uses records from." });
  const had = caps.find((c) => c.id === "shared.data");
  if (had) had.kinds = kinds;
  else caps.push({ id: "shared.data", reason: RECORDS_REASON, kinds });
}

/** For the person, before they add the app. */
export function recordsNotes(html: string): string[] {
  const { kinds } = usesRecords(html) ? usedRecordKinds(html) : { kinds: [] };
  if (kinds.length === 0) return [];
  const many = kinds.map((k) => kindWords(k).many);
  return [`It can use ${many.length > 1 ? `${many.slice(0, -1).join(", ")} and ${many.at(-1)}` : many[0]} from other apps you choose. Mini asks you about each app.`];
}

/** One app that keeps records of a kind, and how it stands with this one. */
export interface RecordSource {
  app: string;
  appName: string;
  set: string;
  title: string;
  chosen: boolean;
  /** waiting: its records are on their way. asks: the person has not said yes, or took it back. gone: the app, or this set of it, is not here. */
  state: "waiting" | "ready" | "asks" | "gone" | "problem" | "free";
  says: string;
  count: number;
}
export interface RecordsInfo {
  state: "looking" | "none" | "choose" | "ready" | "asks" | "gone" | "problem";
  /** What to show in place of the list when it is empty, and beside it when one app of several is out. "" when all is well. */
  says: string;
  sources: RecordSource[];
  /** There may be more than is given: an app gives its latest 500. */
  more: boolean;
  /** The rows are made up: this is Builder's preview, where no other app is reached. */
  sample: boolean;
}
export interface SharedRecordRow {
  /** `<app id>/<set id>/<record id>`: the same record wherever it is met. */
  ref: string;
  /** The refs of records that were joined into this one, where there are any. */
  was?: string[];
  id: string;
  name: string;
  app: string;
  appName: string;
  values: Record<string, unknown>;
  fields: Array<{ id: string; name: string; kind: string; value: unknown }>;
}
export interface RecordsHandle {
  kind: string;
  watch(fn: (rows: SharedRecordRow[], info: RecordsInfo) => void): () => void;
  list(): Promise<{ rows: SharedRecordRow[]; info: RecordsInfo }>;
  choose(): Promise<RecordsInfo>;
}

interface Found {
  app: string;
  appName: string;
  set: string;
  title: string;
  description?: string;
  fields: Array<{ id: string; name: string; kind: string }>;
  record: { kind: string; one: string; name: string; table?: string };
  allowed: boolean;
  /** Why it may not be read, when the person turned it off in Mini. */
  says?: string;
}
interface RecordsBootConfig {
  words: Record<string, string>;
  says: Record<string, { one: string; many: string }>;
  prefix: string;
  maxWatch: number;
  rowsMax: number;
}

/** What `parts` get of a kind, to add to its handle: item by item the other things a page can do with such records. */
export interface RecordTools {
  host: SharedBootHost;
  preview: boolean;
  kind: string;
  words: { one: string; many: string };
  /** The apps that keep this kind, as the host says now. */
  find(): Promise<Found[]>;
  /** The rows there are now, without asking for any. */
  rows(): SharedRecordRow[];
  fail(err: unknown): void;
}

/**
 * The page side, when the page uses `mini.records`. `parts`: sources of serialised functions `(handle, tools) => members` that add to
 * each handle.
 */
export function sharedRecordsBootSource(html: string, parts: readonly string[] = []): string {
  if (!usesRecords(html)) return "";
  const { kinds, words } = usedRecordKinds(html);
  const cfg: RecordsBootConfig = { words, says: Object.fromEntries(kinds.map((k) => [k, kindWords(k)])), prefix: CHOICE_PREFIX, maxWatch: 24, rowsMax: 500 };
  const json = JSON.stringify(cfg).replace(/</g, "\\u003c");
  return `\n(${bootSharedRecords.toString()})(window,${json},(${sharedDataCalls.toString()}),(${recordChooser.toString()}),[${parts.map((p) => `(${p})`).join(",")}]);`;
}

type Part = (handle: RecordsHandle, tools: RecordTools) => Record<string, unknown>;

/** Serialised into the page — must not reference anything outside its own body. */
function bootSharedRecords(win: Window & { __mb?: unknown }, cfg: RecordsBootConfig, makeCalls: typeof sharedDataCalls, makeChooser: typeof recordChooser, parts: Part[]) {
  const mb = win.__mb as { plug?: (fn: (host: unknown, local: unknown, fail: (err: unknown) => void) => Record<string, unknown>) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const doc = win.document;
  type Host = SharedBootHost & { watch?(fn: (keys: string[] | null) => void): void };
  type Feed = { stop: () => void; rows: SharedRecordRow[]; full: boolean; state: RecordSource["state"]; says: string; asked: boolean };
  type Choice = { app: string; set: string; appName: string };

  mb.plug((given, _local, fail) => {
    const host = given as Host | null;
    if (!host) return {};
    const preview = typeof host.dump === "function";
    const calls = makeCalls(doc, host, cfg);
    const hidden = () => doc.visibilityState === "hidden" || doc.documentElement.hasAttribute("data-frame-hidden");
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    const keyOf = (s: { app: string; set: string }) => `${s.app}/${s.set}`;

    const choiceOf = async (kind: string): Promise<Choice[]> => {
      const got = (await host.cap("storage.kv", "get", { key: cfg.prefix + kind })) as { value?: { apps?: unknown } } | null;
      const apps = got?.value?.apps;
      return Array.isArray(apps) ? apps.filter((c): c is Choice => !!c && typeof c === "object" && text((c as Choice).app) !== "" && text((c as Choice).set) !== "").slice(0, 12) : [];
    };

    /** What Mini says of a chosen app that is not there: gone, turned off, or without these records now. */
    const away = new Map<string, string>();
    // One question to the host for all the kinds of a page, however many lists start at once.
    let finding: Promise<Found[]> | null = null;
    let tooOld = false;
    const findAll = (): Promise<Found[]> => {
      finding ??= Promise.all(Object.keys(cfg.says).map(choiceOf))
        .then((had) => host.cap("shared.data", "find", { known: had.flat().map((c) => ({ app: c.app, set: c.set })).slice(0, 12) }))
        .then((r) => {
          tooOld = false;
          away.clear();
          for (const a of ((r as { away?: Array<Record<string, unknown>> } | null)?.away ?? []) as Array<Record<string, unknown>>) if (text(a?.says)) away.set(`${text(a.app)}/${text(a.set)}`, text(a.says));
          const sets = (r as { sets?: unknown } | null)?.sets;
          return Array.isArray(sets) ? (sets as Found[]).filter((s) => s && typeof s === "object" && s.record && Array.isArray(s.fields)) : [];
        })
        .catch((err: unknown) => {
          if ((err as { code?: unknown } | null)?.code !== "not_found") throw err;
          tooOld = true;
          return [];
        })
        .finally(() => {
          finding = null;
        });
      return finding;
    };

    const rowsOf = (set: Found, given: unknown): SharedRecordRow[] => {
      const rows = (given as { rows?: unknown } | null)?.rows;
      const out: SharedRecordRow[] = [];
      for (const row of Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []) {
        const id = text(row?._id);
        if (!id) continue;
        const values: Record<string, unknown> = {};
        for (const f of set.fields) values[f.id] = row[f.id] ?? null;
        const name = String(values[set.record.name] ?? "").trim() || `${set.record.one.charAt(0).toUpperCase()}${set.record.one.slice(1)} without a name`;
        const was = Array.isArray(row?._was) ? row._was.filter((x): x is string => typeof x === "string" && x !== "").map((x) => `${keyOf(set)}/${x}`) : [];
        out.push({ ref: `${keyOf(set)}/${id}`, ...(was.length > 0 ? { was } : {}), id, name, app: set.app, appName: set.appName, values, fields: set.fields.map((f) => ({ id: f.id, name: f.name, kind: f.kind, value: values[f.id] ?? null })) });
      }
      return out;
    };

    const make = (kind: string): RecordsHandle => {
      const say = cfg.says[kind] ?? { one: kind, many: kind };
      const listeners = new Set<(rows: SharedRecordRow[], info: RecordsInfo) => void>();
      const feeds = new Map<string, Feed>();
      let found: Found[] | null = null;
      let chosen: Choice[] | null = null;
      let trouble = "";
      let lookedAt = 0;
      let lookTurn = 0;
      let queued = false;

      const rowsNow = (): SharedRecordRow[] => {
        if (preview) return samples();
        const all: SharedRecordRow[] = [];
        for (const c of chosen ?? []) all.push(...(feeds.get(keyOf(c))?.rows ?? []));
        return all.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
      };
      const samples = (): SharedRecordRow[] =>
        ["one", "two", "three"].map((n) => {
          const name = `Sample ${say.one} ${n}`;
          return { ref: `sample.app/${kind}/${n}`, id: n, name, app: "sample.app", appName: "Sample app", values: { name }, fields: [{ id: "name", name: "Name", kind: "text", value: name }] };
        });

      const mayNot = (appName: string) => `This app may not read ${say.many} from ${appName}. Choose it again to allow that.`;

      const infoNow = (): RecordsInfo => {
        if (preview) return { state: "ready", says: "", sources: [], more: false, sample: true };
        const picked = chosen ?? [];
        const sources: RecordSource[] = picked.map((c) => {
          const set = found?.find((s) => keyOf(s) === keyOf(c));
          const feed = feeds.get(keyOf(c));
          const appName = set?.appName ?? c.appName;
          const base = { app: c.app, appName, set: c.set, title: set?.title ?? "", chosen: true, count: feed?.rows.length ?? 0 };
          if (found && !set) return { ...base, state: "gone", says: away.get(keyOf(c)) ?? `${appName} is not here any more, or no longer keeps ${say.many}.`, count: 0 };
          if (feed) return { ...base, state: feed.state, says: feed.says };
          if (set && !set.allowed) return { ...base, state: "asks", says: set.says || mayNot(appName) };
          return { ...base, state: "waiting", says: "" };
        });
        for (const s of found ?? []) if (!picked.some((c) => keyOf(c) === keyOf(s))) sources.push({ app: s.app, appName: s.appName, set: s.set, title: s.title, chosen: false, state: "free", says: "", count: 0 });
        const more = [...feeds.values()].some((f) => f.full);
        const done = (state: RecordsInfo["state"], says: string): RecordsInfo => ({ state, says, sources, more, sample: false });
        if (tooOld) return done("problem", "Update Mini to use records from your other apps.");
        if (trouble) return done("problem", trouble);
        if (found === null || chosen === null) return done("looking", `Looking for ${say.many}…`);
        const mine = sources.filter((s) => s.chosen);
        if (mine.length === 0) return found.length === 0 ? done("none", `None of your apps keeps ${say.many} yet.`) : done("choose", `Choose which app your ${say.many} come from.`);
        const off = mine.find((s) => s.says);
        const ready = mine.filter((s) => s.state === "ready");
        if (ready.length > 0) {
          const empty = ready.length === mine.length && ready.every((s) => s.count === 0);
          return done("ready", off?.says ?? (empty ? `There are no ${say.many} in ${ready.map((s) => s.appName).join(" or ")} yet.` : ""));
        }
        if (off) return done(off.state === "asks" || off.state === "gone" ? off.state : "problem", off.says);
        // Mini's question can be missed at the edge of the window.
        const asked = mine.filter((s) => feeds.get(keyOf(s))?.asked);
        return done("looking", asked.length > 0 ? `Mini is asking whether this app may read ${say.many} from ${asked.map((s) => s.appName).join(" and ")}.` : `Looking for ${say.many}…`);
      };

      const tell = () => {
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          if (listeners.size === 0) return;
          const [rows, info] = [rowsNow(), infoNow()];
          for (const fn of [...listeners]) {
            try {
              fn(rows, info);
            } catch (err) {
              fail(err);
            }
          }
        });
      };

      const drop = (key: string) => {
        feeds.get(key)?.stop();
        feeds.delete(key);
      };
      /** Starts what is chosen and may be read, and `asking`, which the person pressed for just now: only that raises Mini's question. */
      const follow = (asking: readonly string[] = []) => {
        for (const key of [...feeds.keys()]) {
          const set = found?.find((s) => keyOf(s) === key);
          // Fresh discovery explicitly says this source is no longer readable.
          // Retire the old feed; discovery never starts a new permission question.
          if (!chosen?.some((c) => keyOf(c) === key) || !set || set.allowed === false) drop(key);
        }
        for (const c of chosen ?? []) {
          const key = keyOf(c);
          const set = found?.find((s) => keyOf(s) === key);
          if (asking.includes(key)) drop(key);
          if (!set || feeds.has(key) || !(set.allowed || asking.includes(key))) continue;
          const feed: Feed = { stop: () => {}, rows: [], full: false, state: "waiting", says: "", asked: !set.allowed };
          feeds.set(key, feed);
          feed.stop = calls.watch(
            set.app,
            set.set,
            (data) => {
              if (feeds.get(key) !== feed) return;
              set.allowed = true;
              const rows = (data as { rows?: unknown[] } | null)?.rows;
              Object.assign(feed, { rows: rowsOf(set, data), full: Array.isArray(rows) && rows.length >= cfg.rowsMax, state: "ready", says: "", asked: false });
              tell();
            },
            (says, why) => {
              if (feeds.get(key) !== feed) return;
              if (why === "stopped" || why === "gone") {
                drop(key);
                void look(true);
                return;
              }
              const no = why === "said_no", unavailable = why === "source_unavailable";
              // What was read stays on transient failure, but a confirmed retired source is not a new grant question.
              Object.assign(feed, { state: no ? "asks" : "problem", says: no ? mayNot(set.appName) : says, asked: false, ...(no || unavailable ? { rows: [], full: false } : {}) });
              tell();
            },
          );
        }
        tell();
      };

      const look = async (again = false): Promise<void> => {
        if (preview || (!again && found && Date.now() - lookedAt < 5000)) return tell();
        lookedAt = Date.now();
        const turn = ++lookTurn;
        try {
          const [sets, choice] = await Promise.all([findAll(), choiceOf(kind)]);
          if (turn !== lookTurn) return;
          found = sets.filter((s) => s.record.kind === kind);
          chosen = choice;
          trouble = "";
        } catch (err) {
          if (turn !== lookTurn) return;
          trouble = err instanceof Error && err.message ? err.message : "Mini could not look for them now.";
        }
        if (listeners.size > 0) follow();
        else tell();
      };

      const onVisible = () => {
        if (!hidden() && listeners.size > 0) void look();
      };
      // Mini marks the page of an app in a tab that is not on screen, which raises no event of its own.
      const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
      const seen = Observer ? new Observer(onVisible) : null;
      host.watch?.((keys) => {
        if (listeners.size > 0 && (keys === null || keys.includes(cfg.prefix + kind))) void look(true);
      });

      const watch: RecordsHandle["watch"] = (fn) => {
        if (typeof fn !== "function") return () => {};
        const own = (rows: SharedRecordRow[], info: RecordsInfo) => fn(rows, info);
        listeners.add(own);
        if (listeners.size === 1) {
          doc.addEventListener("visibilitychange", onVisible);
          seen?.observe(doc.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });
        }
        void look();
        return () => {
          if (!listeners.delete(own) || listeners.size > 0) return;
          doc.removeEventListener("visibilitychange", onVisible);
          seen?.disconnect();
          for (const key of [...feeds.keys()]) drop(key);
        };
      };
      const list: RecordsHandle["list"] = () =>
        new Promise((resolve) => {
          const stop = watch((rows, info) => {
            if (info.state === "looking" || info.sources.some((s) => s.chosen && s.state === "waiting")) return;
            resolve({ rows, info });
            queueMicrotask(() => stop());
          });
        });

      const save = async (next: Choice[], asking: string[]) => {
        await host.cap("storage.kv", "set", { key: cfg.prefix + kind, value: { apps: next } });
        lookTurn += 1;
        chosen = next;
        follow(asking);
      };
      const choose: RecordsHandle["choose"] = async () => {
        await look(true);
        if (preview || trouble || tooOld) return infoNow();
        const [sets, had] = [found ?? [], chosen ?? []];
        const asChoice = (s: Found): Choice => ({ app: s.app, set: s.set, appName: s.appName });
        const [only] = sets;
        // With one app there is nothing to choose between: Mini's own question names it.
        if (sets.length === 1 && only && had.length === 0) {
          await save([asChoice(only)], [keyOf(only)]);
          return infoNow();
        }
        const on = await makeChooser(
          doc,
          say,
          sets.map((s) => ({ key: keyOf(s), name: s.appName, note: s.title, on: had.some((c) => keyOf(c) === keyOf(s)) })),
        );
        if (!on) return infoNow();
        const asking = sets.filter((s) => on.includes(keyOf(s)) && (!s.allowed || feeds.get(keyOf(s))?.state === "asks")).map(keyOf);
        await save(sets.filter((s) => on.includes(keyOf(s))).map(asChoice), asking);
        return infoNow();
      };

      const handle: RecordsHandle = { kind, watch, list, choose };
      const tools: RecordTools = { host, preview, kind, words: say, find: async () => (await findAll()).filter((s) => s.record.kind === kind), rows: rowsNow, fail };
      for (const part of parts) {
        try {
          Object.assign(handle, part(handle, tools));
        } catch (err) {
          fail(err);
        }
      }
      return Object.freeze(handle);
    };

    const handles = new Map<string, RecordsHandle>();
    return {
      records: (word: unknown): RecordsHandle => {
        const kind = cfg.words[String(word ?? "").trim()];
        if (!kind) throw new Error('Name one of the kinds this app was made with, as in mini.records("customer").');
        const had = handles.get(kind);
        if (had) return had;
        const made = make(kind);
        handles.set(kind, made);
        return made;
      },
    };
  });
}

/**
 * Mini's window for choosing which apps the records come from, drawn over the page like the one of a record (openRecord.ts). Gives the
 * keys that are ticked, or null when it is closed without. Serialised into the page — must not reference anything outside its own body.
 */
export function recordChooser(doc: Document, say: { one: string; many: string }, apps: Array<{ key: string; name: string; note: string; on: boolean }>): Promise<string[] | null> {
  const CSS = [
    ":host{all:initial;color-scheme:inherit}",
    "dialog{box-sizing:border-box;width:min(25rem,calc(100vw - 2rem));max-height:calc(100vh - 4rem);padding:0;border:1px solid var(--border,var(--hair));border-radius:var(--r-2xl,14px);background:var(--card,var(--pop,Canvas));color:var(--text,var(--ink,CanvasText));box-shadow:var(--pop-shadow,none);font:400 var(--fs-body,calc(13px*var(--text-scale,1)))/1.5 var(--font,system-ui,sans-serif);overflow:hidden}",
    "dialog[open]{display:flex;flex-direction:column}",
    "dialog::backdrop{background:var(--scrim-modal,transparent)}",
    "header{padding:var(--sp-4,16px) var(--sp-4,16px) var(--sp-3,12px)}",
    "h2{margin:0;font-size:var(--fs-lg,calc(16px*var(--text-scale,1)));font-weight:600;line-height:1.35;outline:none}",
    "p{margin:var(--sp-1,4px) 0 0;color:var(--muted)}",
    ".list{flex:0 1 auto;min-height:0;overflow:auto;display:grid;gap:var(--sp-1,4px);padding:0 var(--sp-2,8px) var(--sp-3,12px)}",
    "label{display:flex;align-items:center;gap:var(--sp-3,12px);min-height:2.75rem;padding:var(--sp-1,4px) var(--sp-2,8px);border-radius:var(--r-lg,10px);cursor:pointer}",
    "label:hover{background:var(--hover,transparent)}",
    "label:focus-within{outline:2px solid var(--accent,Highlight);outline-offset:-2px}",
    "label>span{display:grid;min-width:0;flex:1}",
    "label b{font-weight:500;overflow-wrap:anywhere}",
    "label small{font-size:var(--fs-sm,calc(12px*var(--text-scale,1)));color:var(--muted);overflow-wrap:anywhere}",
    "input{flex:none;width:1.1rem;height:1.1rem;margin:0;accent-color:var(--accent);outline:none}",
    // On Linux the browser draws an empty one white, also in the dark.
    "input:not(:checked){appearance:none;border:1.5px solid var(--muted,GrayText);border-radius:4px;background:transparent}", // style-ok: a tick box in the made app, as round as the browser's own
    "footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:var(--sp-2,8px);padding:var(--sp-3,12px) var(--sp-4,16px);border-top:1px solid var(--border,var(--hair))}",
    "button{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:2.25rem;padding:0 var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:transparent}",
    "button:hover{border-color:var(--muted)}",
    "button.main{border-color:transparent;background:var(--accent);color:var(--on-accent,Canvas)}",
    "button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
    "@media (pointer:coarse){button{min-height:2.75rem}}",
  ].join("\n");
  return new Promise((resolve) => {
    const el = (tag: string, text = "", cls = ""): HTMLElement => {
      const e = doc.createElement(tag);
      if (text) e.textContent = text;
      if (cls) e.className = cls;
      return e;
    };
    const holder = doc.createElement("mini-record-apps");
    const root = holder.attachShadow({ mode: "closed" });
    const style = el("style", CSS);
    const dialog = doc.createElement("dialog");
    dialog.setAttribute("aria-labelledby", "title");
    const back = doc.activeElement as HTMLElement | null;
    let over = false;
    const end = (keys: string[] | null) => {
      if (over) return;
      over = true;
      if (dialog.open) dialog.close();
      holder.remove();
      back?.focus?.();
      resolve(keys);
    };
    const button = (text: string, press: () => void, cls = "") => {
      const b = el("button", text, cls);
      b.setAttribute("type", "button");
      b.addEventListener("click", press);
      return b;
    };
    const head = el("header");
    const title = el("h2", apps.length ? `Where do your ${say.many} come from?` : `None of your apps keeps ${say.many} yet`);
    title.id = "title";
    title.tabIndex = -1;
    head.append(title, el("p", apps.length ? "Mini asks you before this app reads a new one. Nothing in them is changed." : "Add an app that does, or make one in Builder. It shows up here by itself."));
    const foot = el("footer");
    if (apps.length === 0) {
      foot.append(button("Close", () => end(null), "main"));
      dialog.append(head, foot);
    } else {
      const list = el("div", "", "list");
      const boxes = apps.map((a) => {
        const row = el("label");
        const box = doc.createElement("input");
        box.type = "checkbox";
        box.checked = a.on;
        const words = el("span");
        words.append(el("b", a.name), el("small", a.note));
        row.append(box, words);
        list.append(row);
        return { key: a.key, box };
      });
      foot.append(button("Cancel", () => end(null)), button("Use these", () => end(boxes.filter((b) => b.box.checked).map((b) => b.key)), "main"));
      dialog.append(head, list, foot);
    }
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      end(null);
    });
    // A key pressed in Mini's window is not one for the app under it.
    dialog.addEventListener("keydown", (e) => e.stopPropagation());
    root.append(style, dialog);
    doc.body.append(holder);
    dialog.showModal();
    title.focus();
  });
}
