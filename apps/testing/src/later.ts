/// <reference types="vite/client" />
// What Testing reads after its first screen: an answer, a run and the pretend answers soon after it opens, and the dialogs
// when they are asked for.
import { laterPart } from "@mini/kit";

export const AnswerView = laterPart(() => import("./ui/Answer").then((m) => m.AnswerView), { soon: true });
export const PageView = laterPart(() => import("./ui/PageView").then((m) => m.PageView), { soon: true });
export const RunView = laterPart(() => import("./ui/RunView").then((m) => m.RunView), { soon: true });

export const CompareView = laterPart(() => import("./ui/Compare").then((m) => m.CompareView));
export const OpenDialog = laterPart(() => import("./ui/Dialogs").then((m) => m.OpenDialog));
export const PagePicker = laterPart(() => import("./ui/Dialogs").then((m) => m.PagePicker));
export const SaveDialog = laterPart(() => import("./ui/Dialogs").then((m) => m.SaveDialog));
export const ValuesSheet = laterPart(() => import("./ui/Dialogs").then((m) => m.ValuesSheet));
export const NoAnswer = laterPart(() => import("./ui/NoAnswer").then((m) => m.NoAnswer));
export const PretendView = laterPart(() => import("./ui/Pretend").then((m) => m.PretendView));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [AnswerView, CompareView, OpenDialog, PagePicker, SaveDialog, ValuesSheet, NoAnswer, PageView, PretendView, RunView]) await part.ready().catch(() => {});
