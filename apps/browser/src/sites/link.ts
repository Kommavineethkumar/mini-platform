// The Browser's side of `coding.page` (@mini/sdk/site): the pages from this computer that are open here, for the Editor of the person
// who is building them ("Your page, checked as you save", Labs `labsYourPage` of the Editor). No page is read and nothing is loaded
// until the Editor opens the link, and all of it goes when it closes. Private tabs, agents' tabs and pages from anywhere else are
// never in it.
import { parseSiteCheck, SITE_BEFORE, SITE_CHECK, SITE_LINK, SITE_PICTURE, SITE_SHOW, SITE_VERSION } from "@mini/sdk/site";
import { mini } from "../mini";
import type { Sites } from "./live";

const EDITOR_APP = "dev.mini.editor";

export function startSites(load: () => Promise<{ Sites: typeof Sites }> = () => import("./live")): void {
  let open = 0, turn = 0, sites: Sites | null = null;
  const begin = async () => {
    const mine = ++turn, { Sites } = await load();
    if (!open || mine !== turn || sites) return;
    sites = new Sites({ publish: (state) => link?.publish(state) });
    sites.begin();
  };
  const link = mini.link?.provide(SITE_LINK, {
    version: SITE_VERSION,
    onOpen: (from) => {
      if (from.appId !== EDITOR_APP) return false;
      open++;
      void begin().catch(() => { /* it did not load: the Editor is told nothing, and asks again when it opens */ });
      return true;
    },
    onClose: () => {
      if (open > 0 && --open === 0) { turn++; sites?.close(); sites = null; link?.publish({ v: 1, sites: [] }); }
    },
    onCall: (name, args, from) => {
      if (from.appId !== EDITOR_APP || !sites) return { ok: false };
      if (name === SITE_CHECK) { const ask = parseSiteCheck(args); if (ask) sites.check(ask.save, ask.files); return { ok: !!ask }; }
      if (name === SITE_BEFORE) { sites.before(); return { ok: true }; }
      const id = (args as { id?: unknown } | null)?.id;
      if (name === SITE_PICTURE) return (typeof id === "string" && sites.picture(id)) || { ok: false };
      return { ok: name === SITE_SHOW && typeof id === "string" && sites.show(id) };
    },
  });
}
