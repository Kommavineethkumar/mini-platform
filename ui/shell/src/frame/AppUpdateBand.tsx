// SHL-02 / UPD-04: a band-level Mini update mark. The host's scheduled check (state/appUpdate.ts) already knows when a newer
// Mini exists; this shows one quiet icon in the top band while it does. Pressing it opens a small sheet with what the check
// knows (version, release date, pre-release) and how the update installs today, never a modal: Later closes it, Open release
// page opens the same page Settings › About links, and Details opens About.
// Nothing new is fetched or sent: it only reads the status the shell already holds. The signed download, the check and the
// swap at quit that UPD-04 describes need the host (no signed update feed or installer exists yet), so they are not here.
import { useEffect, useState } from "preact/hooks";
import { Button, IconButton, Popover } from "@mini/kit";
import type { AppUpdateStatus } from "../api/client";
import { appUpdate } from "../state/appUpdate";
import { openCore } from "../state/store";

type Available = NonNullable<AppUpdateStatus["available"]>;

export function appUpdateBandLabel(version: string): string {
  return `Mini ${version} is available. Show details`;
}

/** The sheet's first line: "Released Nov 2, 2026 · pre-release", or what is known of it. Pure, so the wording is tested. */
export function appUpdateFacts(a: Pick<Available, "published" | "prerelease">): string {
  const d = a.published ? new Date(a.published) : undefined;
  const when = d && !Number.isNaN(d.getTime()) ? `Released ${d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}` : "";
  return [when, a.prerelease ? "pre-release" : ""].filter(Boolean).join(" · ");
}

/** How the update installs today (UPD-03): by hand, from the release page, after checking it. */
export const APP_UPDATE_HOW = "Mini does not download or install updates by itself yet. Get the new build from its release page, check it against SHA256SUMS, and install it over this one. Your data stays.";

/** The release page to open: only the https page the host built for this version. */
export function appUpdatePage(a: Pick<Available, "url">): string {
  return /^https:\/\//.test(a.url) ? a.url : "";
}

export function AppUpdateBand() {
  const next = appUpdate.value?.available;
  const [anchor, setAt] = useState<{ x: number; y: number; version: string; url: string } | null>(null);
  const at = next && anchor?.version === next.version && anchor.url === next.url ? anchor : null;
  // A different release or destination needs its own deliberate open, even if the old release later reappears.
  useEffect(() => { if (anchor && !at) setAt(current => current === anchor ? null : current); }, [anchor, at]);
  if (!next) return null;
  const close = () => setAt(null);
  const facts = appUpdateFacts(next);
  const page = appUpdatePage(next);
  return (
    <span class="tb-update nodrag" data-mini-region="shell.topband.update" data-mini-region-label="Mini update">
      <IconButton icon="update" label={appUpdateBandLabel(next.version)} color="var(--accent)" haspopup="dialog" expanded={!!at}
        onClick={(e: MouseEvent) => {
          if (at) { close(); return; }
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt({ x: r.right - 300, y: r.bottom + 6, version: next.version, url: next.url });
        }} />
      {at && (
        <Popover x={at.x} y={at.y} width={300} role="dialog" label={`Mini ${next.version}`} onClose={close}>
          <div class="tb-update-sheet" data-testid="app-update-sheet" style={{ display: "grid", gap: "var(--sp-2)", padding: "var(--sp-25)" }}>
            <div style={{ fontWeight: "var(--fw-semibold)" }}>Mini {next.version}</div>
            {facts && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{facts}</div>}
            <div style={{ fontSize: "var(--fs-sm)" }}>{APP_UPDATE_HOW}</div>
            <fieldset aria-label="Update actions" style={{ minWidth: 0, margin: 0, padding: 0, border: 0 }}>
              <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end", flexWrap: "wrap" }}>
                <Button size="sm" kind="ghost" onClick={close}>Later</Button>
                <Button size="sm" onClick={() => { close(); void openCore("settings", "", { section: "about" }); }}>Details</Button>
                {page && <a class="btn primary sm" href={page} target="_blank" rel="noopener noreferrer" onClick={close}>Open release page</a>}
              </div>
            </fieldset>
          </div>
        </Popover>
      )}
    </span>
  );
}
