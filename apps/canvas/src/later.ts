/// <reference types="vite/client" />
// What Canvas reads after its first screen: the board opens without the pen for notes on top, the pickers and the menus,
// which are read soon after.
import { laterPart } from "@mini/kit";

export const SayComposer = laterPart(() => import("./SayBubble").then((m) => m.SayComposer));
export const RollCall = laterPart(() => import("./RollList").then((m) => m.RollCall));
export const LayoutGallery = laterPart(() => import("./LayoutGallery").then((m) => m.LayoutGallery));
export const AnnotateLayer = laterPart(() => import("./AnnotateLayer").then((m) => m.AnnotateLayer), { soon: true });
export const BoardContextMenu = laterPart(() => import("./BoardContextMenu").then((m) => m.BoardContextMenu), { soon: true });
export const StylePicker = laterPart(() => import("./StylePicker").then((m) => m.StylePicker));
export const TypingBar = laterPart(() => import("./WordsBar").then((m) => m.TypingBar), { soon: true });
export const WordsField = laterPart(() => import("./WordsField").then((m) => m.WordsField), { soon: true });
export const LayPages = laterPart(() => import("./pages/LayPages").then((m) => m.LayPages));
export const ThingPicker = laterPart(() => import("./ThingPicker").then((m) => m.ThingPicker));
export const MakePartDialog = laterPart(() => import("./PartsPanel").then((m) => m.MakePartDialog));
export const PeekLayer = laterPart(() => import("./PeekLayer").then((m) => m.PeekLayer));
export const CardEditor = laterPart(() => import("./CardEditor").then((m) => m.CardEditor), { soon: true });
export const NotesPanel = laterPart(() => import("./NotesPanel").then((m) => m.NotesPanel));
export const FindBar = laterPart(() => import("./FindBar").then((m) => m.FindBar));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [PeekLayer, SayComposer, CardEditor, FindBar, RollCall, LayoutGallery, AnnotateLayer, BoardContextMenu, StylePicker, TypingBar, WordsField, LayPages, MakePartDialog, NotesPanel, ThingPicker]) await part.ready().catch(() => {});
