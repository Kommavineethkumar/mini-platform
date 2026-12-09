import type { PackFrame } from "../../state/themePack";

/** The Appearance > Sidebar controls a frame may honour. */
export type SidebarOption = "layout" | "collapse" | "hoverReveal" | "colour" | "transparency" | "width";

export interface FrameSidebarOptions {
  /** The sidebar options that change something in this frame. Every other one is ignored by the frame. */
  supports: SidebarOption[];
  /** One short user-facing sentence for when some options do nothing here; absent when all of them apply. */
  note?: string;
}

const ALL: SidebarOption[] = ["layout", "collapse", "hoverReveal", "colour", "transparency", "width"];

const own = (name: string): string => `${name} has its own side surface; only Sidebar colour applies, the other sidebar options apply to the Classic look.`;

/**
 * What each frame does with the sidebar options. Classic is Mini's own sidebar and honours all of them. A pack's frame draws
 * its own chrome (rail, page, island, dial), so layout, collapse, hover reveal, transparency and width have no equivalent in
 * it; Sidebar colour washes the frame's list surface where it has one (frames that draw their list as shapes or type on the
 * bare window have none).
 */
export const FRAME_SIDEBAR_OPTIONS: Record<PackFrame, FrameSidebarOptions> = {
  classic: { supports: ALL },
  lamp: { supports: ["colour"], note: own("Night") },
  ruler: { supports: ["colour"], note: own("Spine") },
  leaf: { supports: ["colour"], note: own("Pencil") },
  wall: { supports: [], note: "Shapes has no sidebar; these options apply to the Classic look." },
  poster: { supports: [], note: "Poster has no sidebar; these options apply to the Classic look." },
  island: { supports: ["colour"], note: own("Pearl") },
  dial: { supports: ["colour"], note: own("Dial") },
  sheet: { supports: [], note: "Matte draws its own sidebar; these options apply to the Classic look." },
  tint: { supports: ["colour"], note: own("Tint") },
};

export function frameSupports(frame: PackFrame, option: SidebarOption): boolean {
  return FRAME_SIDEBAR_OPTIONS[frame]?.supports.includes(option) ?? false;
}

/** The sentence to show beside the sidebar options for this frame, or undefined when every option applies. */
export function frameOptionNote(frame: PackFrame): string | undefined {
  return FRAME_SIDEBAR_OPTIONS[frame]?.note;
}

/** Mini's own look draws the top bar, with the island in it. A pack's frame draws its own chrome and has neither. */
export function frameHasTopBar(frame: PackFrame): boolean {
  return frame === "classic";
}

/** The sentence shown in place of the top bar's options in a frame that has no top bar. */
export const NO_TOP_BAR_NOTE = "This theme has no top bar; the island shows in the Classic look.";
