// The worker's side of data shared with other apps (developer/shared-data.md): one function for each set the manifest offers. Only the
// host calls it, after the person said yes to the app that reads.
//
//   export default defineWorker<Actions & OffersData>({ ...actions, ...offerData({ upcoming: async (ctx) => rows }) });
import type { WorkerCtx } from "./worker";

export const OFFER_CALL = "shared.data.host.v1";
export type OfferedRow = Record<string, string | number | boolean | null | undefined>;
type Rows = readonly OfferedRow[];
export type OffersData = { [OFFER_CALL]: { input: { set: string }; output: { rows: Rows } } };

export function offerData(sets: Record<string, (ctx: WorkerCtx) => Rows | Promise<Rows>>): { [OFFER_CALL]: (input: { set: string }, ctx: WorkerCtx) => Promise<{ rows: Rows }> } {
  return {
    async [OFFER_CALL](input, ctx) {
      const give = Object.hasOwn(sets, input.set) ? sets[input.set] : undefined;
      if (!give) throw Object.assign(new Error("This app has no such data."), { code: "not_found" });
      return { rows: await give(ctx) };
    },
  };
}
