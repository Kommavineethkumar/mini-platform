/// <reference types="vite/client" />
// What Keep in touch reads after its first screen: the list opens without a person's own page and form, which are read soon
// after.
import { laterPart } from "@mini/kit";

export const PersonForm = laterPart(() => import("./PersonForm").then((m) => m.PersonForm), { soon: true });
export const PersonPage = laterPart(() => import("./PersonPage").then((m) => m.PersonPage), { soon: true });

export const ImportDialog = laterPart(() => import("./ImportDialog").then((m) => m.ImportDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [ImportDialog, PersonForm, PersonPage]) await part.ready().catch(() => {});
