// The Browser's side of `coding.look` (@mini/sdk/page-look): what became of the page being built after the Agent changed its code, for
// the person's eyes in the Agent ("Your page after a change", Labs `labsPageAfter` of the Agent). Nothing is loaded and no page is
// read until the Agent opens the link and says that a run begins. Private tabs, agents' tabs and pages from anywhere else never are.
import { LOOK_HOLD, LOOK_LINK, LOOK_PICTURE, LOOK_SHOW, LOOK_TURN, LOOK_VERSION, parseLookAsk } from "@mini/sdk/page-look";
import { mini } from "../mini";
import type { Looks } from "./looks";

const AGENT_APP = "dev.mini.agent";

export function startLooks(load: () => Promise<{ Looks: typeof Looks }> = () => import("./looks")): void {
  let open = 0, looks: Promise<Looks> | null = null;
  const made = () => { looks ??= load().then(({ Looks }) => new Looks({ publish: (state) => link?.publish(state) })); return looks; };
  const link = mini.link?.provide(LOOK_LINK, {
    version: LOOK_VERSION,
    onOpen: (from) => { if (from.appId !== AGENT_APP) return false; open++; return true; },
    onClose: () => {
      if (open === 0 || --open > 0) return;
      void looks?.then((l) => l.close(), () => { /* it never loaded */ });
      looks = null;
      link?.publish({ v: 1, looks: [] });
    },
    onCall: async (name, args, from) => {
      const ask = parseLookAsk(args);
      if (from.appId !== AGENT_APP || !open || !ask) return { ok: false };
      const l = await made();
      if (name === LOOK_HOLD) { l.hold(ask.key); return { ok: true }; }
      if (name === LOOK_TURN) { void l.turn(ask.key, ask.files).catch(() => { /* the page went away: nothing is said of it */ }); return { ok: true }; }
      if (name === LOOK_PICTURE) return l.picture(ask.key) ?? { ok: false };
      return { ok: name === LOOK_SHOW && l.show(ask.key) };
    },
  });
}
