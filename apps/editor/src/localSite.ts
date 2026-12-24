// "See your site beside" (the More menu): while a command in Terminal serves a page on this computer (`coding.site`, docs/INTEGRATION.md),
// the Editor offers to open it next to the code. The address is the one the command printed; nothing here checks that it answers.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { CODING_SITE_LINK, CODING_SITE_RANGE, type CodingSite, parseCodingSite } from "@mini/sdk/coding-site";

export function useLocalSite(): CodingSite | null {
  const [site, setSite] = useState<CodingSite | null>(null);
  useEffect(() => {
    const link = mini.link?.consume?.(CODING_SITE_LINK, { range: CODING_SITE_RANGE });
    if (!link) return;
    const offs = [
      link.on("state", (v) => { const now = parseCodingSite(v); setSite((was) => (was?.url === now?.url ? was : now)); }),
      link.on("status", (s) => { if (s.state !== "up") setSite(null); }),
    ];
    return () => { for (const off of offs) off(); link.close(); };
  }, []);
  return site;
}

/** Next to the code when the window has room for one more pane, in front otherwise: the shell sees to it. */
export function openSiteBeside(site: CodingSite): void {
  void mini.intents.send({ intent: "open.url", data: { url: site.url }, beside: true })
    .then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch(() => {});
}
