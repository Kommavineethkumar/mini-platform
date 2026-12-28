/// <reference types="vite/client" />
// What Files reads after its first screen: the folder opens without the sheets that work on files, which are read when they
// are asked for.
import { laterPart } from "@mini/kit";

export const KeysDialog = laterPart(() => import("./KeysDialog").then((m) => m.KeysDialog));
export const FolderPicker = laterPart(() => import("./FolderPicker").then((m) => m.FolderPicker), { soon: true });
export const TrashSheet = laterPart(() => import("./TrashSheet").then((m) => m.TrashSheet));
export const DiffPane = laterPart(() => import("./changed/DiffPane").then((m) => m.DiffPane));
export const AskPanel = laterPart(() => import("./askfolder/AskPanel").then((m) => m.AskPanel));
export const ComparePicker = laterPart(() => import("./compare/ComparePicker").then((m) => m.ComparePicker));
export const CompareSheet = laterPart(() => import("./compare/CompareSheet").then((m) => m.CompareSheet));
export const CopiesSheet = laterPart(() => import("./copies/CopiesSheet").then((m) => m.CopiesSheet));
export const PageView = laterPart(() => import("./previews/PageView").then((m) => m.PageView), { soon: true });
export const RenameSheet = laterPart(() => import("./pick/RenameSheet").then((m) => m.RenameSheet), { soon: true });
export const ReadySheet = laterPart(() => import("./sendready/ReadySheet").then((m) => m.ReadySheet));
export const PapersSheet = laterPart(() => import("./papers/PapersSheet").then((m) => m.PapersSheet));
export const KeepSheet = laterPart(() => import("./keepfolder/KeepSheet").then((m) => m.KeepSheet));
export const GoTo = laterPart(() => import("./start/GoTo").then((m) => m.GoTo));
export const SpaceSheet = laterPart(() => import("./space/SpaceSheet").then((m) => m.SpaceSheet));
export const TidySheet = laterPart(() => import("./tidy/TidySheet").then((m) => m.TidySheet));
export const AwaySheet = laterPart(() => import("./belongs/AwaySheet").then((m) => m.AwaySheet));
export const ZipFile = laterPart(() => import("./zip/ZipFile").then((m) => m.ZipFile));
export const ZipList = laterPart(() => import("./zip/ZipList").then((m) => m.ZipList));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [KeysDialog, FolderPicker, TrashSheet, PageView, AskPanel, AwaySheet, DiffPane, ComparePicker, CompareSheet, CopiesSheet, RenameSheet, KeepSheet, PapersSheet, ReadySheet, SpaceSheet, GoTo, TidySheet, ZipFile, ZipList]) await part.ready().catch(() => {});
