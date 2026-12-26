// What was typed in a form and not saved, kept while it is typed: Mini closed by a crash or a power cut loses none of it. Kept in the
// app's own storage on this device, one value for each form, and sent nowhere. The same form has the words back when it is opened
// again, and the app says at its start that there are some (`LeftForm`). Saving a form, or leaving it by one's own choice, takes
// it off the page, and with that what was kept is gone.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "./components";
import { LinkButton } from "./parts/linkButton";
import { Banner } from "./parts/banner";

type Values = Record<string, unknown>;
/** `form` says which one it is ("add", "edit:c12"), `name` what the person calls the thing it is about, `quiet`: they chose not now. */
interface Kept { form: string; name: string; at: number; quiet?: true; /** Only the fields that were changed, and those that go `along`. */ values: Values }

const PREFIX = "typed.form.";
/** How long typing rests before it is kept. */
export const KEEP_FORM_MS = 600;
/** Nobody comes back to words this old. */
const MAX_AGE = 60 * 86_400_000;

interface FormKv { get(key: string, workspace?: string): Promise<unknown>; set(key: string, value: unknown, workspace?: string): Promise<unknown>; delete(key: string, workspace?: string): Promise<unknown>; list(prefix: string, workspace?: string): Promise<string[]> }
/** `mini`. In a page without storage nothing is kept. */
export interface FormHost { kv?: FormKv; context?: { workspace?: string } }
/** Storage as it is now: every read and write names the workspace, so what was typed in one never lands in another. */
function storeOf(host: FormHost) {
  const { kv } = host, ws = host.context?.workspace;
  return typeof kv?.list !== "function" ? undefined : {
    get: async (form: string) => readKept(await kv.get(PREFIX + form, ws)), set: (k: Kept) => kv.set(PREFIX + k.form, k, ws), delete: (form: string) => kv.delete(PREFIX + form, ws),
    forms: async () => (await kv.list(PREFIX, ws)).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length)),
  };
}
export function readKept(v: unknown): Kept | null {
  const k = v as Partial<Kept> | null | undefined;
  if (!k || typeof k !== "object" || typeof k.form !== "string" || typeof k.at !== "number" || !k.values || typeof k.values !== "object" || Array.isArray(k.values)) return null;
  return { form: k.form, name: typeof k.name === "string" ? k.name : "", at: k.at, values: k.values, ...(k.quiet ? { quiet: true as const } : {}) };
}
const changedIn = (now: Values, was: Values): Values => Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])));

/**
 * Keeps the fields of an open form. `form`: which one, undefined for a form that is not kept. `put` writes fields into the form:
 * those that were kept, once they are read, and those it began with after "Start over". Nothing is put over what was typed meanwhile.
 * `base`: what an empty form holds, for one that was opened with something in it already.
 * `along`: fields that were filled in for the person and depend on the day, like "Since: today". They are kept beside anything that was
 * typed, so that a form that is opened again days later still means the day it was written on.
 */
export function useKeptForm<T extends object>(host: FormHost, form: string | undefined, name: string, values: T, put: (values: T) => void, base?: Partial<T>, along: readonly (keyof T & string)[] = []): KeptForm {
  const began = useRef<T>({ ...values, ...base }), live = useRef({ values, put, name });
  live.current = { values, put, name };
  const [back, setBack] = useState(false), [read, setRead] = useState(false);
  const stored = useRef("{}"), waiting = useRef<{ timer: ReturnType<typeof setTimeout>; write: () => void } | null>(null), line = useRef<Promise<unknown>>(Promise.resolve());
  const [store] = useState(() => storeOf(host));
  // One write after another, so that words that were saved can't come back after they were cleared away.
  const write = (v: Kept | null) => { line.current = line.current.then(() => (v ? store?.set(v) : store?.delete(form ?? ""))).catch(() => {}); };
  const flush = useCallback(() => { const w = waiting.current; waiting.current = null; if (w) { clearTimeout(w.timer); w.write(); } }, []);
  useLayoutEffect(() => {
    if (!store || form === undefined) return;
    let on = true;
    void store.get(form).then((k) => {
      if (!on) return;
      if (k) {
        stored.current = JSON.stringify(k.values);
        const known = Object.fromEntries(Object.entries(k.values).filter(([f]) => f in began.current));
        if (Date.now() - k.at < MAX_AGE && Object.keys(known).length && !Object.keys(changedIn(live.current.values as Values, began.current as Values)).length) {
          live.current.put({ ...began.current, ...known } as T);
          setBack(true);
        }
      }
      setRead(true);
    }, () => {}); // could not be read: nothing is written over it
    return () => {
      on = false;
      if (waiting.current) { clearTimeout(waiting.current.timer); waiting.current = null; }
      if (stored.current !== "{}") { stored.current = "{}"; write(null); }
    };
  }, [form]);
  const typed = changedIn(values as Values, began.current as Values);
  const changed: Values = Object.keys(typed).length ? { ...Object.fromEntries(along.map((k) => [k, values[k]])), ...typed } : typed, text = JSON.stringify(changed);
  useEffect(() => {
    if (!read) return;
    if (waiting.current) { clearTimeout(waiting.current.timer); waiting.current = null; }
    if (text === stored.current) return;
    if (text === "{}") { stored.current = text; write(null); return; }
    waiting.current = { timer: setTimeout(flush, KEEP_FORM_MS), write: () => { stored.current = text; write({ form: form as string, name: live.current.name, at: Date.now(), values: changed }); } };
  }, [read, text]);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden); window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", flush); };
  }, [flush]);
  return { back, startOver: () => { setBack(false); live.current.put(began.current); } };
}
export interface KeptForm { /** What was typed before is in the form again. */ back: boolean; startOver: () => void }

/** The line at the top of a form that has its words back. */
export function TypedBack({ kept, also }: { kept: KeptForm; /** What could not be kept: "Photos have to be added again." */ also?: string }) {
  return kept.back ? <p class="hint" role="status">What you typed is back.{also ? ` ${also}` : ""} <LinkButton size="inline" onClick={kept.startOver}>Start over</LinkButton></p> : null;
}

/** The form of a list that others share: its words come back in that list only. */
export const formIn = (form: string, list: string): string => `${form}@${list}`;
const short = (s: string): string => (s.length > 60 ? `${s.slice(0, 59)}…` : s);

interface LeftFormProps {
  host: FormHost; /** "a chore", for one without a name yet. */ what: string;
  /** The shared list on show (`formIn`), or left out for the person's own. */ list?: string;
  /** A form or another dialog is open, and with that the line has been answered. */ busy: boolean;
  nameOf: (id: string) => string | undefined; onGoOn: (id?: string) => void;
  /** For forms that are neither "add" nor "edit:<id>": what to say of one, "gone" when what it was about is not there, null when it is not known here. */
  other?: (form: string) => { title: string; goOn: () => void } | "gone" | null;
}
/**
 * Says at the app's start that a form was open when Mini closed: "You were adding “Clean the oven”". The forms are "add" and "edit:<id>";
 * `nameOf` finds what an edit was about, and one that is gone is not brought up. Not now leaves it be: the words come back only when
 * that form is opened again.
 */
export function LeftForm({ host, what, list = "", busy, nameOf, onGoOn, other }: LeftFormProps) {
  const [left, setLeft] = useState<Kept | null>(null), [store] = useState(() => storeOf(host));
  const about = (k: Pick<Kept, "form" | "name">): { title: string; goOn: () => void } | "gone" | null => {
    const cut = k.form.indexOf("@"), form = cut < 0 ? k.form : k.form.slice(0, cut);
    if ((cut < 0 ? "" : k.form.slice(cut + 1)) !== list) return null;
    if (form === "add") return { title: `You were adding ${k.name ? `“${short(k.name)}”` : what}`, goOn: () => onGoOn() };
    if (!form.startsWith("edit:")) return other?.(form) ?? null;
    const id = form.slice(5), name = nameOf(id);
    return name === undefined ? "gone" : { title: `You were changing “${short(name)}”`, goOn: () => onGoOn(id) };
  };
  const live = useRef(about);
  live.current = about;
  useEffect(() => {
    if (!store) return;
    let on = true;
    void (async () => {
      const all: Kept[] = [];
      for (const form of await store.forms()) {
        const k = await store.get(form), old = !k || Date.now() - k.at >= MAX_AGE, says = old ? "gone" : live.current(k);
        if (says === "gone") void store.delete(form).catch(() => {}); else if (says && k && !k.quiet) all.push(k);
      }
      if (on) setLeft(all.sort((a, b) => b.at - a.at)[0] ?? null);
    })().catch(() => {});
    return () => { on = false; };
  }, [store]);
  useEffect(() => { if (busy) setLeft(null); }, [busy]);
  const says = left && !busy ? about(left) : null;
  if (!left || !says || says === "gone") return null;
  return <Banner icon="history" title={says.title} onDismiss={() => { void store?.set({ ...left, quiet: true }).catch(() => {}); setLeft(null); }} dismissLabel="Not now"
    action={<Button size="sm" onClick={() => { setLeft(null); says.goOn(); }}>Go on</Button>} />;
}

/** Lines of an app that are kept without a form of their own, by name: written a moment after each pause, gone once they are empty. */
export function keptLines(host: FormHost) {
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  let line: Promise<unknown> = Promise.resolve();
  const write = (store: ReturnType<typeof storeOf>, form: string, text: string) => { line = line.then(() => (text ? store?.set({ form, name: "", at: Date.now(), values: { text } }) : store?.delete(form))).catch(() => {}); };
  return {
    keep(form: string, text: string): void {
      const store = storeOf(host);
      clearTimeout(waiting.get(form)); waiting.delete(form);
      if (text.trim()) waiting.set(form, setTimeout(() => { waiting.delete(form); write(store, form, text); }, KEEP_FORM_MS)); else write(store, form, "");
    },
    /** What was kept, by name, for the names that `mine` knows. */
    async read(mine: (form: string) => boolean): Promise<Map<string, string>> {
      const store = storeOf(host), all = new Map<string, string>();
      for (const form of store ? (await store.forms().catch(() => [])).filter(mine) : []) {
        const k = await store?.get(form).catch(() => null), text = k?.values.text;
        if (typeof text === "string" && k && Date.now() - k.at < MAX_AGE) all.set(form, text);
      }
      return all;
    },
  };
}
