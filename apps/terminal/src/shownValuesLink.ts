// Terminal's side of `coding.values` (@mini/sdk/shown-values), for the Editor's "See a value when it runs". Nothing is read, kept or
// loaded until the Editor opens the link, which it does only while its switch is on; all of it goes when the Editor closes it.
import { mini } from "@mini/sdk";
import { NO_VALUES, VALUES_LINK, VALUES_LIST, VALUES_VERSION } from "@mini/sdk/shown-values";
import type { LiveSession } from "./live";
import type { ShownValues } from "./shownValues";

const EDITOR_APP = "dev.mini.editor";

export interface ShownValuesLink { started(id: string): void; ended(id: string): void; close(): void }

export function shownValuesLink(sessions: () => ReadonlyMap<string, LiveSession>): ShownValuesLink {
  let open = 0, closed = false, values: ShownValues | null = null;
  const link = mini.link?.provide(VALUES_LINK, {
    version: VALUES_VERSION,
    onOpen: (from) => {
      if (from.appId !== EDITOR_APP) return false;
      open++;
      void import("./shownValues").then(({ ShownValues }) => {
        if (closed || !open || values) return;
        values = new ShownValues({ sessions, publish: (state) => link?.publish(state) });
        values.begin();
      }, () => { /* the reader did not load: nobody is told anything, and it asks again when it opens */ });
      return true;
    },
    onClose: () => { if (open > 0 && --open === 0) { values?.close(); values = null; link?.publish(NO_VALUES); } },
    onCall: (name, args, from) => {
      const { id, run } = (args ?? {}) as { id?: unknown; run?: unknown }, list = name === VALUES_LIST && from.appId === EDITOR_APP ? values?.list(id, run) : null;
      return list ? { ok: true, values: list } : { ok: false };
    },
  });
  // The marks are in the terminal by then.
  const soon = (what: (v: ShownValues) => void) => { if (values) setTimeout(() => { if (values) what(values); }, 0); };
  return { started: (id) => soon((v) => v.started(id)), ended: (id) => soon((v) => v.ended(id)), close: () => { closed = true; values?.close(); values = null; link?.close(); } };
}
