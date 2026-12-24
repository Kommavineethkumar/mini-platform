// One app in the launcher: the tile that opens it, its update button, the arrange button and the pin toggle, and (while
// arranging) the inline arrange bar. In the Pinned group the same markup is drawn as an icon tile (launcher.css).
import { AppIcon, Chip, Icon, formatShortcut, shortcutTitle } from "@mini/kit";
import { api } from "../../api/client";
import type { LauncherApp } from "../../state/launcherModel";
import type { ArrangeOption, ArrangeTarget } from "../../state/launcherArrange";
import { categoryIcon, togglePin, type LauncherGroupId } from "../../state/launcher";
import { UpdateButton } from "../UpdateButton";
import { ArrangeBar } from "./ArrangeBar";
import { useIconLayers } from "./tileIcon";
import { tiltMove, tiltRest } from "./tilt";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** The number key as aria-keyshortcuts writes it: Meta+1 on macOS, Control+1 elsewhere. */
const keyName = (digit: number) => `${isMac ? "Meta" : "Control"}+${digit}`;

/** The DOM id of an app's tile. */
export const launcherOptionId = (appId: string) => `lc-opt-${appId.replace(/[^\w.-]/g, "_")}`;

export interface TileProps {
  row: LauncherApp;
  group: LauncherGroupId;
  index: number;
  /** This tile's arrange bar is open. */
  arranging: boolean;
  /** The targets for the open bar. */
  options?: ArrangeOption[];
  /** Being dragged: how far from where it started. */
  lift?: { dx: number; dy: number };
  /** A dragged pin would land before or after this tile. */
  gap?: "before" | "after";
  /** The number key that opens this tile, 1 to 9 (flow LIB-17), shown as ⌘1 or Ctrl+1. */
  digit?: number;
  /** Return in the search field opens this tile: marked, with a ↵ hint, while the field has focus. */
  isDefault?: boolean;
  /** Every app is in the same one place, so the place badge is left out (the title still names it). */
  quietScope?: boolean;
  onOpen(row: LauncherApp): void;
  onArrange(row: LauncherApp, target: ArrangeTarget): void;
  onToggleArrange(row: LauncherApp, group: LauncherGroupId): void;
  onDragStart(row: LauncherApp, group: LauncherGroupId, e: PointerEvent): void;
}

export function Tile({ row, group, index, arranging, options, lift, gap, digit, isDefault, quietScope, onOpen, onArrange, onToggleArrange, onDragStart }: TileProps) {
  const { app, pinned } = row;
  const name = app.manifest.name;
  const iconLayers = useIconLayers(app);
  const what = app.manifest.description ?? app.manifest.category ?? "";
  return (
    <>
      <div class="lc-row" data-app={app.id} data-index={index} data-lift={lift ? "" : undefined} data-gap={gap} data-arranging={arranging ? "" : undefined} data-default={isDefault ? "" : undefined}
        style={lift ? { transform: `translate(${lift.dx}px, ${lift.dy}px) scale(1.04)` } : undefined}>
        <button type="button" class="lc-open" id={launcherOptionId(app.id)} onClick={() => onOpen(row)} onPointerDown={(e) => { tiltRest(e.currentTarget); onDragStart(row, group, e as unknown as PointerEvent); }}
          onPointerMove={group === "pinned" ? (e) => tiltMove(e as unknown as PointerEvent) : undefined} onPointerLeave={group === "pinned" ? (e) => tiltRest(e.currentTarget) : undefined}
          aria-keyshortcuts={`${digit ? `${keyName(digit)} ` : ""}${group === "pinned" ? "Alt+Enter Alt+Shift+ArrowLeft Alt+Shift+ArrowRight" : "Alt+Enter"}`}
          title={`${name}\n${row.badges.map((b) => b.label).join(" · ")}${row.required ? "\nRequired by your organisation" : ""}`}>
          <span class="lc-ico" aria-hidden="true"><AppIcon src={api.iconUrl(app.id)} size={group === "pinned" ? 44 : 28} fallback={categoryIcon(app)} layers={iconLayers} /></span>
          <span class="lc-t">
            <span class="lc-n">{name}</span>
            {what && <span class="lc-s"><span class="d">{what}</span></span>}
          </span>
          <span class="lc-badges">
            {!quietScope && row.badges.slice(0, 2).map((b) => <Chip key={b.label} size="sm" tone={b.origin === "org" ? "progress" : "neutral"} class={b.active ? "lc-badge" : "lc-badge lc-badge-off"}>{b.label}</Chip>)}
            {!quietScope && row.badges.length > 2 && <Chip size="sm" class="lc-badge" title={row.badges.slice(2).map((b) => b.label).join(", ")}>+{row.badges.length - 2}</Chip>}
            {row.required && <Chip size="sm" tone="warn" class="lc-badge">Required</Chip>}
          </span>
        </button>
        {isDefault && <span class="lc-ret" aria-hidden="true">{formatShortcut("Enter")}</span>}
        {digit ? <span class="lc-num" aria-hidden="true">{formatShortcut(`Mod+${digit}`)}</span>
          // A row with no number key keeps the key's room, so the badges of every row line up in one column.
          : group !== "pinned" && <span class="lc-num lc-num-slot" aria-hidden="true">{formatShortcut("Mod+9")}</span>}
        <UpdateButton appId={app.id} class="lc-upd" />
        <button type="button" class="lc-arr" aria-expanded={arranging} aria-label={`Choose where to open ${name}`} title={shortcutTitle("Open as…", "Alt+Enter")} onClick={() => onToggleArrange(row, group)}>
          <Icon name="columns" size={15} />
        </button>
        <button type="button" class="lc-pin" aria-pressed={pinned} aria-label={pinned ? `Unpin ${name} from the sidebar` : `Pin ${name} to the sidebar`} title={pinned ? "Unpin from the sidebar" : "Pin to the sidebar"} onClick={() => togglePin(app)}>
          <Icon name="pin" size={15} />
        </button>
      </div>
      {arranging && options && <ArrangeBar label={`Open ${name} as`} options={options} onPick={(t) => onArrange(row, t)} onClose={() => onToggleArrange(row, group)} />}
    </>
  );
}
