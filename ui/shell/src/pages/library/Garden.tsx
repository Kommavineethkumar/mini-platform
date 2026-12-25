// Apps that grow (labs.grow): Library › Installed as a garden of tiles (state/grow.ts, state/growStore.ts). A tile's size follows how
// much the app helps you on this device; it fades, then wilts, when unused; and it always says why in a sentence, so size and grey
// are never the only signal. A wilted tile may ask "Uninstall it?": the press only opens the app's own Uninstall with its usual
// confirmation. "Not now" keeps the nudge quiet. Nothing here removes, disables or hides an app, and nothing is sent anywhere.
//
// "Weeks from now" (the hub's slider) previews the garden ahead if use goes on as it is (state/grow.ts `projectTile`). While it is
// past now the garden says plainly that it is a preview, the tiles keep their places, and no tile offers removal; moving it back
// to now, or leaving the page, shows the live garden. It changes, notes and stores nothing.
import { useState } from "preact/hooks";
import { Button, Pill, Range } from "@mini/kit";
import type { GrowTile } from "../../state/grow";
import { GROW, nudgeText } from "../../state/grow";
import type { AppEntry } from "../../state/appList";
import { AppIcon } from "../common/ui";
import { installedStatus } from "./logic";

/** Biggest first, wilted last, then by name: a stable order that does not jump while you look. */
export function gardenOrder(list: readonly AppEntry[], tiles: ReadonlyMap<string, GrowTile>): AppEntry[] {
  const rank = (t: GrowTile | undefined) => (t?.stage === "wilted" ? -1 : t?.size ?? 0);
  return [...list].sort((x, y) => rank(tiles.get(y.app.id)) - rank(tiles.get(x.app.id)) || x.app.manifest.name.localeCompare(y.app.manifest.name));
}

const ICON: Record<GrowTile["size"], number> = { 1: 24, 2: 32, 3: 44, 4: 56 };

const weeksWord = (w: number) => (w === 0 ? "Now" : w === 1 ? "1 week" : `${w} weeks`);

export function Garden({ list, tiles, preview, counting, onOpen, onRemove, onNotNow, onStartOver }: {
  list: readonly AppEntry[];
  tiles: ReadonlyMap<string, GrowTile>;
  /** The tiles `weeks` ahead if use goes on as it is (a preview). Without it there is no "Weeks from now" slider. */
  preview?: (weeks: number) => ReadonlyMap<string, GrowTile>;
  /** App use counting is on (the host's usage setting): when off, tiles keep the size they had. */
  counting: boolean;
  onOpen: (appId: string) => void;
  onRemove: (appId: string) => void;
  onNotNow: (appId: string) => void;
  onStartOver: () => void;
}) {
  const [weeks, setWeeks] = useState(0);
  const ahead = preview && weeks > 0 ? weeks : 0;
  // The live order, also while previewing: tiles change size in place rather than jump about under the slider.
  const ordered = gardenOrder(list, tiles);
  const shown = preview && ahead ? preview(ahead) : tiles;
  return (
    <div class="grow-wrap">
      <div class="grow-note muted">
        <span>Tiles grow with how often you open an app, how long you use it and, a little, how often you use its widgets, and wilt after six weeks unused. What Mini notes stays on this device.{!counting && " Mini is not counting how you use it (Settings › Privacy and security › Privacy and data: Suggest widgets from how I use Mini), so tiles keep the size they had."}</span>
        <Button size="sm" kind="ghost" onClick={onStartOver}>Start over</Button>
      </div>
      {preview && (
        <div class="grow-ahead">
          <Range label="Weeks from now" value={weeks} min={0} max={GROW.previewWeeks} step={1} width="min(320px, 100%)" format={weeksWord} onInput={setWeeks}
            hint="Preview how the tiles would look if you keep using your apps as you do now. Nothing changes." />
          {ahead > 0 && <Button size="sm" kind="ghost" onClick={() => setWeeks(0)}>Back to now</Button>}
        </div>
      )}
      <p class="grow-preview-note" aria-live="polite" hidden={!ahead}>
        {ahead > 0 && `Preview: the garden in ${weeksWord(ahead)} if you keep using your apps as you do now, worked out from what Mini has noted. Nothing is changed or removed.`}
      </p>
      <ul class="grow-garden" data-preview={ahead ? "" : undefined}
        aria-label={ahead ? `Installed apps as they would look in ${weeksWord(ahead)} (preview)` : "Installed apps by how much you use them"}>
        {ordered.map(({ app: a }) => {
          const t = shown.get(a.id);
          const size = t?.size ?? 2;
          const status = installedStatus(a);
          const whyId = `grow-why-${a.id}`;
          return (
            <li key={a.id} class="grow-tile" data-size={size} data-stage={t?.stage ?? "growing"}>
              <button type="button" class="grow-open" data-app-row={a.id} aria-describedby={whyId} onClick={() => onOpen(a.id)} title={`${a.manifest.name} settings`}>
                <span class="grow-icon" aria-hidden="true"><AppIcon appId={a.id} name={a.manifest.name} category={a.manifest.category} size={ICON[size]} /></span>
                <span class="grow-name">{a.manifest.name}</span>
              </button>
              {status.kind !== "ok" && <span class="grow-pill"><Pill kind={status.kind}>{status.text}</Pill></span>}
              <p id={whyId} class="grow-why muted">{t?.sentence ?? "Mini is still reading how you use it."}</p>
              {t?.nudge && !ahead && (
                <div class="grow-nudge">
                  <span>{nudgeText(t.weeks)}</span>
                  <span class="grow-nudge-acts">
                    <Button size="sm" label={`Uninstall ${a.manifest.name}…`} onClick={() => onRemove(a.id)}>Uninstall…</Button>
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
