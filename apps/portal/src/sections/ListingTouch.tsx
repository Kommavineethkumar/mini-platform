// What it can touch on a listing (Labs `labs.touch`, portal.html#touch): the package's access drawn as the same map a
// person reads when they install, for the approver deciding the listing. Model and words in ../touch.ts. Nothing here can
// be pressed: tiles are list items, and the plain words beside them are text, so the map adds no Tab stop.
import { useEffect, useId, useState } from "preact/hooks";
import { Chip, Icon } from "@mini/kit";
import * as api from "../portal";
import { bare } from "../util";
import { compareLine, listingAreas, listingCaps, plainLines, previousApproved, summaryLine, tileWords, type Previous } from "../touch";
import type { Listing } from "../types";

type MapListing = Pick<Listing, "capabilities"> & Partial<Pick<Listing, "id" | "packageId" | "version" | "scopeKind" | "scopeId" | "orgId" | "status" | "name">>;

/** The newest version of the same app approved for the same scope, read once for a pending listing. Quiet on failure. */
function usePrevious(l: MapListing, enabled: boolean): Previous | undefined {
  const [prev, setPrev] = useState<Previous | undefined>(undefined);
  const org = bare(l.orgId);
  const ready = enabled && l.status === "pending" && Boolean(org && l.id && l.packageId && l.version && l.scopeKind);
  useEffect(() => {
    setPrev(undefined);
    const { id, packageId, version, scopeKind, scopeId } = l;
    if (!ready || !id || !packageId || !version || !scopeKind) return;
    let live = true;
    api.orgListings(org, "approved").then(
      (rows) => { if (live) setPrev(previousApproved({ id, packageId, version, scopeKind, scopeId }, rows)); },
      () => { /* an approver who cannot read the other listings sees the map without the comparison */ },
    );
    return () => { live = false; };
  }, [ready, org, l.id, l.packageId, l.version, l.scopeKind, l.scopeId]);
  return prev;
}

export function ListingTouch({ listing, previous: given }: { listing: MapListing; previous?: Previous | null }) {
  const mapId = useId();
  const looked = usePrevious(listing, given === undefined);
  const previous = given === undefined ? looked : given ?? undefined;
  const caps = listingCaps(listing.capabilities);
  const areas = listingAreas(caps, previous ? listingCaps(previous.capabilities) : undefined);
  const name = listing.name || listing.packageId || "This app";
  const lines = plainLines(name, areas);
  const hasNew = areas.some((a) => a.tiles.some((t) => t.isNew || t.wider));
  const hasDropped = areas.some((a) => a.tiles.some((t) => t.dropped));
  return (
    <div class="pt-touch" data-testid="listing-touch">
      <div class="pt-touch-head">
        <span class="cap">What it can touch</span>
        <span class="pt-touch-legend" aria-hidden="true">
          <span><i class="pt-touch-key" data-k="lit" />Can reach</span>
          <span><i class="pt-touch-key" data-k="amber" />Sensitive</span>
          {hasNew && <span><i class="pt-touch-key" data-k="new" />New</span>}
        </span>
      </div>
      <p class="pt-touch-summary">{summaryLine(areas)}</p>
      {previous && listing.version && <p class="pt-touch-compare">{compareLine(areas, listing.version, previous.version)}</p>}
      <div class="pt-touch-areas">
        {areas.map((a) => (
          <section key={a.id} aria-labelledby={`pt-touch-${mapId}-${a.id}`}>
            <div class="pt-touch-area-h" id={`pt-touch-${mapId}-${a.id}`}>{a.name}</div>
            <ul class="pt-touch-tiles">
              {a.tiles.map((t) => (
                <li key={t.id} class="pt-touch-tile" data-cap={t.id} data-state={t.state} data-amber={t.amber || undefined} data-new={t.isNew || undefined}
                  data-wider={t.wider || undefined} data-dropped={t.dropped || undefined} title={t.state === "lit" ? tileWords(t) : t.name}>
                  <Icon name={t.icon} size={14} />
                  <span class="pt-touch-name">{t.name}</span>
                  {t.wider ? <span class="pt-touch-tag" data-k="wider">Wider</span> : t.isNew ? <span class="pt-touch-tag" data-k="new">New</span> : null}
                  {t.dropped && <span class="pt-touch-tag" data-k="dropped">No longer asks</span>}
                  <span class="sr-only">{tileWords(t)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {lines.length > 0 && (
        <div class="pt-touch-says">
          <div class="pt-touch-says-h">In plain words</div>
          <ul>
            {lines.map((l) => (
              <li key={l.id} data-cap={l.id}>
                <span class="pt-touch-dot" data-amber={l.amber || undefined} data-new={l.isNew || undefined} aria-hidden="true" />
                <span class="pt-touch-says-text"><span>{l.text}</span>{l.notes.length > 0 && <span class="muted pt-touch-notes">{l.notes.join(" · ")}</span>}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {hasDropped && previous && <p class="muted pt-touch-foot">Tiles marked No longer asks were asked for by {previous.version} and are out of reach in this version.</p>}
      {caps.length > 0 && (
        <details class="pt-touch-ids">
          <summary>Technical details of what it asks for</summary>
          <div class="pt-facts-caps">
            {caps.map((c) => <Chip key={c.id} size="sm" class="mono" title={c.reason}>{c.id}{Array.isArray(c.hosts) && c.hosts.length ? `: ${c.hosts.join(", ")}` : ""}{c.mode ? ` (${String(c.mode)})` : ""}</Chip>)}
          </div>
        </details>
      )}
    </div>
  );
}
