// What a person typed into a form of a made app and has not saved: kept while they type, there again when the form opens, and gone
// once it is saved or cancelled. A draft stays in the app's own storage on this computer, under keys of its own. It is no record:
// it is never shared with the workspace, never in a copy, an export or an example, and no action or other app can read it.
// The forms are `fields` (blocks.ts) and Mini's own window of a record (openRecord.ts); both reach this through `mini.draft`.
// Design: docs/design/builder-app-forms.md. Serialised into the page with `toString()`: nothing here may use anything outside
// its own body. Pure: no DOM, no Preact.
import type { SaveQueue } from "./saving";

/** kv prefix of a draft: `df:<list>:<record id>`, or `df:<list>:+<what it was started from>` for a new one. */
export const DRAFT_PREFIX = "df:";
export const DRAFT_LIMITS = {
  /** Drafts kept at once: the oldest goes. */
  many: 40,
  /** One that nobody came back to for this long goes. */
  days: 30,
  /** Characters of one as JSON. More is not kept: the record itself could not be either (records.ts `RECORD_LIMITS.record`). */
  size: 64_000,
  /** A form that is read is saved in the same breath. Later than this, a save is of something else. */
  savedMs: 20_000,
} as const;

/** `v`: the fields the person changed, as the form holds them. `w`: how those were when the form opened. `at`: ms. */
export interface Draft {
  at: number;
  v: Record<string, unknown>;
  w: Record<string, unknown>;
}
/** One form's own. */
export interface DraftHold {
  /** What was kept before this form opened, or null. */
  readonly kept: Draft | null;
  keep(v: Record<string, unknown>, w: Record<string, unknown>): void;
  drop(): void;
  /** The form's values were asked for: a save of this list that follows is this form's, and ends its draft. `false`: it was not saved. */
  given(yes: boolean): void;
}

export function draftKeeper(host: { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> } | null, prefix: string, limits: typeof DRAFT_LIMITS, queue: Pick<SaveQueue, "put" | "drop">) {
  const all = new Map<string, Draft>();
  let given: { key: string; table: string; id: string; at: number } | null = null;
  const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const forget = (key: string) => {
    if (all.delete(key)) queue.drop(prefix + key);
  };
  /** Short, and the same for the same thing. */
  const sum = (s: string) => {
    let n = 7;
    for (let i = 0; i < s.length; i++) n = (Math.imul(n, 31) + s.charCodeAt(i)) >>> 0;
    return n.toString(36);
  };
  return {
    /** Before the app's script: every draft of this app. `there`: whether a record of a list still is. */
    load: async (there: (table: string, id: string) => boolean): Promise<void> => {
      const { entries = [] } = ((await host?.cap("storage.kv", "getPrefix", { prefix, limit: 200 })) ?? {}) as { entries?: Array<{ key: string; value: unknown }> };
      for (const { key, value } of entries) {
        const d = value as Draft;
        if (isObject(d) && typeof d.at === "number" && isObject(d.v)) all.set(key.slice(prefix.length), { at: d.at, v: d.v, w: isObject(d.w) ? d.w : {} });
        else queue.drop(key);
      }
      const newest = Array.from(all).sort((a, b) => b[1].at - a[1].at);
      newest.forEach(([key, d], i) => {
        const [table = "", id = ""] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
        if (i >= limits.many || Date.now() - d.at > limits.days * 86_400_000 || (!id.startsWith("+") && !there(table, id))) forget(key);
      });
    },
    /** `from`: what a new record was started with (the client it is for): one begun from another one has a draft of its own. */
    open: (table: string, id: string, from: readonly string[] = [], files?: (v: Record<string, unknown>) => void): DraftHold => {
      const key = `${table}:${id || `+${from.length ? sum(from.join("\n")) : ""}`}`;
      return {
        kept: all.get(key) ?? null,
        keep: (v, w) => {
          given = null;
          const d = { at: Date.now(), v, w };
          if (JSON.stringify(d).length > limits.size) return;
          files?.(v);
          all.set(key, d);
          queue.put(prefix + key, d);
        },
        drop: () => forget(key),
        given: (yes) => {
          given = yes ? { key, table, id, at: Date.now() } : null;
        },
      };
    },
    /** A record was saved or removed. `id` "" for a new one. */
    saved: (table: string, id: string, gone = false): void => {
      if (gone) {
        forget(`${table}:${id}`);
        return;
      }
      if (given && given.table === table && given.id === id && Date.now() - given.at < limits.savedMs) {
        forget(given.key);
        given = null;
      }
    },
    /** The files that drafts name, so that they are not taken for left over. */
    files: (): string[] => Array.from(all.values()).flatMap((d) => Object.values(d.v).flat().flatMap((v) => (isObject(v) && typeof v.id === "string" ? [v.id] : []))),
  };
}
