/// <reference types="vite/client" />
// What Chores reads after its first screen: the list opens without the shared chores, a chore's own page and form, which are
// read soon after.
import { laterPart } from "@mini/kit";

export const ChoreForm = laterPart(() => import("./ChoreForm").then((m) => m.ChoreForm), { soon: true });
export const ChorePage = laterPart(() => import("./ChorePage").then((m) => m.ChorePage), { soon: true });
export const SharedChores = laterPart(() => import("./SharedChores").then((m) => m.SharedChores), { soon: true });

export const ImportChores = laterPart(() => import("./ImportChores").then((m) => m.ImportChores));
export const YearDialog = laterPart(() => import("./YearDialog").then((m) => m.YearDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [ChoreForm, ChorePage, ImportChores, SharedChores, YearDialog]) await part.ready().catch(() => {});
