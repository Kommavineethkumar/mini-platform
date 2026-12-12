import { mini, type MiniCollab } from "@mini/sdk";
import { NOTE_ENTRY_BYTES, validNote } from "../collab";

/** `mini.collab`, when this Mini has it (an older shell, a headless test and a mock may not). */
export const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
/** How the room "notes" (and a personal copy of it) is opened. */
export const ROOM_OPTS = { validate: validNote, maxEntryBytes: NOTE_ENTRY_BYTES };
