/// <reference types="vite/client" />
// What People reads after its first screen: the list opens without a person's own page, which is read soon after.
import { laterPart } from "@mini/kit";

export const AddSomeone = laterPart(() => import("./ui/AddSomeone").then((m) => m.AddSomeone), { soon: true });
export const CardCode = laterPart(() => import("./ui/CardCode").then((m) => m.CardCode));
export const ImportLook = laterPart(() => import("./ui/ImportLook").then((m) => m.ImportLook));
export const PersonPage = laterPart(() => import("./ui/PersonPage").then((m) => m.PersonPage), { soon: true });
export const SamePeople = laterPart(() => import("./ui/SamePeople").then((m) => m.SamePeople));
export const GroupPage = laterPart(() => import("./ui/SavedGroups").then((m) => m.GroupPage), { soon: true });
export const SeveralPeople = laterPart(() => import("./ui/SeveralPeople").then((m) => m.SeveralPeople), { soon: true });

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [AddSomeone, CardCode, ImportLook, PersonPage, SamePeople, GroupPage, SeveralPeople]) await part.ready().catch(() => {});
