/// <reference types="vite/client" />
// What Watch and read reads after its first screen: the list opens without a title's own page, which is read soon after.
import { laterPart } from "@mini/kit";

export const EditDialog = laterPart(() => import("./dialogs").then((m) => m.EditDialog), { soon: true });
export const TitlePage = laterPart(() => import("./TitlePage").then((m) => m.TitlePage), { soon: true });

export const DeletedDialog = laterPart(() => import("./dialogs").then((m) => m.DeletedDialog));
export const ExportDialog = laterPart(() => import("./dialogs").then((m) => m.ExportDialog));
export const ImportDialog = laterPart(() => import("./ImportDialog").then((m) => m.ImportDialog));
export const YearPage = laterPart(() => import("./YearPage").then((m) => m.YearPage));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [DeletedDialog, EditDialog, ExportDialog, ImportDialog, TitlePage, YearPage]) await part.ready().catch(() => {});
