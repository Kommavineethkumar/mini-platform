// Shared signals of the island host (kept out of the component so TopBand and the Voice button can read them).
import { signal } from "@preact/signals";
import type { TakeoverMode } from "../../state/island";
import { DEFAULT_SHORTCUT, type Shortcut } from "./shortcut";

/** The mode the island app has been told it is in (the top band is covered while this is not `rest`). */
export const takeover = signal<TakeoverMode>("rest");
/** The voice shortcut the person chose in Voice's settings. */
export const shortcut = signal<Shortcut>(DEFAULT_SHORTCUT);
/** The size the presenting app wants in the middle of the band while at rest (0×0: nothing to show). */
export const dock = signal<{ w: number; h: number }>({ w: 0, h: 0 });
/** Width of the presenter's pill, so the band keeps its layout while the app's box sits over it. */
export const pillW = signal(0);
/** What the desktop said about system-wide shortcuts: unsupported on a Wayland-only session, where registering succeeds but never fires. */
export const globalShortcut = signal<{ supported: boolean; reason?: string; registered: boolean }>({ supported: true, registered: false });
/** Id of the island app's iframe item (key in the bridge's frame registry). */
export const ISLAND_ITEM_ID = "island-host";
/** Id of Voice's session frame: the one place that holds the microphone and the voice session. */
export const SESSION_ITEM_ID = "voice-session-host";
