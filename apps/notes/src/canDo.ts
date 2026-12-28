// "What Notes can do": Mini's own page of Notes' optional features, each with a picture, a line on what it is for and its switch
// (Settings › Labs, Notes). Notes only leads there, so there is one place to turn a feature on and off.
import { mini } from "@mini/sdk";

export const CAN_DO_LABEL = "What Notes can do";
/** `rowAt`: a second press goes there again. */
export const showCanDo = (): void => { void mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "labs-in-notes", rowAt: Date.now() } }); };
