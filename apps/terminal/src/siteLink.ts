// Terminal's side of `coding.site` (@mini/sdk/coding-site): where a running command serves, for the Editor's "See your site beside".
// Only what the bar already shows is told, only to the Editor, and only while it is open. Nothing is looked for or checked for it.
import { mini } from "@mini/sdk";
import { CODING_SITE_LINK, CODING_SITE_VERSION, fitCodingSite } from "@mini/sdk/coding-site";

const EDITOR_APP = "dev.mini.editor";

export interface SiteLink { tell(url: string | null): void; close(): void }

export function siteLink(): SiteLink {
  let open = 0, url: string | null = null;
  const publish = () => { if (open) link?.publish(fitCodingSite(url === null ? null : { url })); };
  const link = mini.link?.provide?.(CODING_SITE_LINK, {
    version: CODING_SITE_VERSION,
    onOpen: (from) => {
      if (from.appId !== EDITOR_APP) return false;
      open++;
      setTimeout(publish, 0); // after the answer to this, which lets it through
      return true;
    },
    onClose: () => { if (open > 0 && --open === 0) link?.publish(fitCodingSite(null)); },
  });
  return { tell: (now) => { if (now !== url) { url = now; publish(); } }, close: () => { open = 0; link?.close(); } };
}

/** The one to tell of when several sessions serve: the session in front, else the one told of before while it still serves, else the newest. */
export function siteToTell(front: string | null, others: readonly string[], told: string | null): string | null {
  return front ?? (told !== null && others.includes(told) ? told : others.at(-1) ?? null);
}
