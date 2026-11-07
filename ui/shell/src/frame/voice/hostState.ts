// Shared signals of the Voice Island host (kept out of the component so TopBand and the Voice button can read them).
import { signal } from "@preact/signals";
import type { TakeoverMode } from "../../state/island";
import { DEFAULT_SHORTCUT, type Shortcut } from "./shortcut";

/** The mode the app has been told it is in (the top band is covered while this is not `rest`). */
export const takeover = signal<TakeoverMode>("rest");
/** The shortcut the person chose in the app's settings. */
export const shortcut = signal<Shortcut>(DEFAULT_SHORTCUT);
/** Id of the host's iframe item (`data-item` on the iframe, key in the bridge's frame registry). */
export const VOICE_ITEM_ID = "voice-island-host";
