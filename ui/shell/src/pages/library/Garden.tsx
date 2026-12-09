// Apps that grow (labs.grow): Library › Installed as a garden of tiles (state/grow.ts, state/growStore.ts). A tile's size follows how
// much the app helps you on this device; it fades, then wilts, when unused; and it always says why in a sentence, so size and grey
// are never the only signal. A wilted tile may ask "Remove it?": the press only opens the app's own Uninstall with its usual
// confirmation. "Not now" keeps the nudge quiet. Nothing here removes, disables or hides an app, and nothing is sent anywhere.
import { Button, Pill } from "@mini/kit";
import type { GrowTile } from "../../state/grow";
import { nudgeText } from "../../state/grow";
import type { AppEntry } from "../../state/appList";
import { AppIcon } from "../common/ui";
import { installedStatus } from "./logic";

/** Biggest first, wilted last, then by name: a stable order that does not jump while you look. */
export function gardenOrder(list: readonly AppEntry[], tiles: ReadonlyMap<string, GrowTile>): AppEntry[] {
  const rank = (t: GrowTile | undefined) => (t?.stage === "wilted" ? -1 : t?.size ?? 0);
  return [...list].sort((x, y) => rank(tiles.get(y.app.id)) - rank(tiles.get(x.app.id)) || x.app.manifest.name.localeCompare(y.app.manifest.name));
}

const ICON: Record<GrowTile["size"], number> = { 1: 24, 2: 32, 3: 44, 4: 56 };

export function Garden({ list, tiles, counting, onOpen, onRemove, onNotNow, onStartOver }: {
  list: readonly AppEntry[];
  tiles: ReadonlyMap<string, GrowTile>;
  /** App use counting is on (the host's usage setting): when off, tiles keep the size they had. */
  counting: boolean;
  onOpen: (appId: string) => void;
  onRemove: (appId: string) => void;
  onNotNow: (appId: string) => void;
  onStartOver: () => void;
}) {
  const ordered = gardenOrder(list, tiles);
  return (
    <div class="grow-wrap">
      <div class="grow-note muted">
        <span>Tiles grow with how often you open an app and how long you use it, and wilt after six weeks unused. What Mini notes stays on this device.{!counting && " Mini is not counting how you use it (Settings › Privacy: Suggest widgets from how I use Mini), so tiles keep the size they had."}</span>
        <Button size="sm" kind="ghost" onClick={onStartOver}>Start over</Button>
      </div>
      <ul class="grow-garden" aria-label="Installed apps by how much you use them">
        {ordered.map(({ app: a }) => {
          const t = tiles.get(a.id);
          const size = t?.size ?? 2;
          const status = installedStatus(a);
          const whyId = `grow-why-${a.id}`;
          return (
            <li key={a.id} class="grow-tile" data-size={size} data-stage={t?.stage ?? "growing"}>
              <button type="button" class="grow-open" aria-describedby={whyId} onClick={() => onOpen(a.id)} title={`${a.manifest.name} settings`}>
                <span class="grow-icon" aria-hidden="true"><AppIcon appId={a.id} name={a.manifest.name} category={a.manifest.category} size={ICON[size]} /></span>
                <span class="grow-name">{a.manifest.name}</span>
              </button>
              {status.kind !== "ok" && <span class="grow-pill"><Pill kind={status.kind}>{status.text}</Pill></span>}
              <p id={whyId} class="grow-why muted">{t?.sentence ?? "Mini is still reading how you use it."}</p>
              {t?.nudge && (
                <div class="grow-nudge">
                  <span>{nudgeText(t.weeks)}</span>
                  <span class="grow-nudge-acts">
                    <Button size="sm" label={`Remove ${a.manifest.name}…`} onClick={() => onRemove(a.id)}>Remove…</Button>
                    <Button size="sm" kind="ghost" label={`Not now for ${a.manifest.name}`} onClick={() => onNotNow(a.id)}>Not now</Button>
                  </span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
