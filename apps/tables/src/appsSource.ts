// Where the records of a view over several apps come from (appsView.ts): the apps the team made in Builder that share their records with
// the workspace. The page reads and changes them through this and knows nothing of rooms or of Mini's messages.
import type { MadeKind, MadeRecord } from "./appsView";

/** Why there are no records of a kind, or that there are. `none`: that app is not in this Mini, or keeps no such records. `unshared`: they are not shared (any more). */
export type KindState = "loading" | "ready" | "offline" | "none" | "unshared" | "failed";
export interface KindRead {
  state: KindState;
  records: readonly MadeRecord[];
  /** This person may change them. */
  mayWrite: boolean;
  /** The names of those who use them, as the app itself offers them. */
  people: readonly string[];
}
export type Changed = { ok: true } | { ok: false; /** A sentence for the person. */ says: string };
export interface AppsSource {
  /** The kinds of record the apps here share, now and when that changes. Null where they could not be asked for. Answers the function that ends it. */
  kinds(on: (kinds: readonly MadeKind[] | null) => void): () => void;
  /** The records of one kind, now and when they change. */
  watch(kind: Pick<MadeKind, "app" | "table">, on: (r: KindRead) => void): () => void;
  /** Changes some fields of one record. `expect` is what they were: somebody else's newer value is not written over. */
  change(kind: Pick<MadeKind, "app" | "table">, id: string, fields: Record<string, unknown>, expect: Record<string, unknown>): Promise<Changed>;
}
