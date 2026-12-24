// A 1-shot `init` (CONTRACT § 5; the SDK's `InitBundle`): what the shell would otherwise post right behind `init`, as fields
// of `init` itself, so an app's first frame is already final. Each field is the payload of the message it stands in for.
// The shell still posts those messages (an app built with an older SDK reads only them); this file only names the fields.

/** The `accent`, `contrast` and `pack` payloads for one app (state/appLooks.ts `lookMessages`). */
export interface LookPayloads {
  accent: { accent: string | null; onAccent?: string };
  contrast: { contrast: "more" | null };
  pack: { tokens: Record<string, string> | null; layout: { field?: string } | null; look?: { c: Record<string, string>; m: string[] } };
}

export interface InitBundleInput {
  look: LookPayloads;
  /** The `appearance` payload (state/appLooks.ts `appearanceMessage`). Optional for callers that predate it. */
  appearance?: { textScale: number | null; density: "compact" | null; transparency: "reduced" | "full" | null; iconPack?: "classic" | null };
  visible: boolean;
  lifecycle: "active" | "hidden";
  motion: string;
  /** Motion "Off": the `motion` message's `off`, which rides on `motion: "reduced"`. */
  off?: boolean;
  sidebarVisible: boolean;
  audience: unknown;
  eventsConnected: boolean;
  /** What applies outside the layout editor; undefined while the editor is open (the frame then hears `layoutEdit.enter`). */
  layoutOverrides?: Record<string, unknown>;
}

/**
 * The bundle's fields for one `init`. The look is always there, defaults included: a reloaded document starts from the kit's
 * own accent and the system's contrast, and null says so. `packLayout` goes only beside a pack that places the field, and
 * `layoutOverrides` only when something applies, as the `layoutEdit.apply` message does for a frame that had nothing.
 */
export function initBundle(i: InitBundleInput): Record<string, unknown> {
  const out: Record<string, unknown> = {
    accent: i.look.accent.accent,
    onAccent: i.look.accent.onAccent ?? null,
    contrast: i.look.contrast.contrast,
    packTokens: i.look.pack.tokens,
    sidebarVisible: i.sidebarVisible,
    audience: i.audience,
    visible: i.visible,
    eventsConnected: i.eventsConnected,
    lifecycle: i.lifecycle,
  };
  if (i.appearance) { out.textScale = i.appearance.textScale; out.density = i.appearance.density; out.transparency = i.appearance.transparency; out.iconPack = i.appearance.iconPack ?? null; }
  if (i.look.pack.look && (i.look.pack.look.m.length > 0 || Object.keys(i.look.pack.look.c).length > 0)) out.packLook = i.look.pack.look;
  if (i.look.pack.layout) out.packLayout = i.look.pack.layout;
  if (i.motion === "system" || i.motion === "full" || i.motion === "reduced") out.motion = i.motion;
  if (out.motion === "reduced" && i.off) out.off = true;
  if (i.layoutOverrides && Object.keys(i.layoutOverrides).length > 0) out.layoutOverrides = i.layoutOverrides;
  return out;
}
