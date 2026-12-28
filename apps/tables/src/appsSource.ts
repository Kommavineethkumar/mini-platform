// Where the records of a view over several apps come from (appsModel.ts): the apps the team made in Builder that share their records with
// the workspace. Mini's window reads and changes them with the person's own access (`mini.appRecords`, CONTRACT § 5).
import { type AppFieldValue, type AppRecordChanged, type AppRecordsRead, mini } from "@mini/sdk";
import type { MadeKind } from "./appsModel";

/** How a kind of record stands here: as Mini says, or not known yet. */
export type KindRead = Omit<AppRecordsRead, "state"> & { state: AppRecordsRead["state"] | "loading" };
export type Changed = AppRecordChanged;
export type Fields = Record<string, AppFieldValue>;
type Of = Pick<MadeKind, "app" | "table">;
export interface AppsSource {
  /** The kinds of record the apps here share, now and when that changes. Null where they could not be asked for. Answers the function that ends it. */
  kinds(on: (kinds: readonly MadeKind[] | null) => void): () => void;
  /** The records of one kind, now and when they change. */
  watch(kind: Of, on: (r: KindRead) => void): () => void;
  /** Changes some fields of one record. `expect` is what they were: somebody else's newer value is not written over. */
  change(kind: Of, id: string, fields: Fields, expect: Record<string, unknown>): Promise<Changed>;
}
export const appsSource: AppsSource = {
  kinds: (on) => mini.appRecords.kinds(on),
  watch: ({ app, table }, on) => mini.appRecords.watch({ app, table }, on),
  change: ({ app, table }, id, fields, expect) => mini.appRecords.change({ app, table, id, fields, expect }),
};
