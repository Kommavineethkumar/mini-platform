/// <reference types="vite/client" />
// What Reader reads after its first screen: the document opens without study, search in every file and the look panel, which
// are read soon after.
import { laterPart } from "@mini/kit";

export const Appearance = laterPart(() => import("./Chrome").then((m) => m.Appearance), { soon: true });
export const Menu = laterPart(() => import("./Chrome").then((m) => m.Menu), { soon: true });
export const FindAll = laterPart(() => import("./findall/FindAll").then((m) => m.FindAll));
export const StudyPanel = laterPart(() => import("./study/StudyPanel").then((m) => m.StudyPanel), { soon: true });
export const FindPdf = laterPart(() => import("./home/FindPdf").then((m) => m.FindPdf));
export const Thumbnails = laterPart(() => import("./view/Thumbnails").then((m) => m.Thumbnails), { soon: true });

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [Appearance, Menu, FindAll, StudyPanel, FindPdf, Thumbnails]) await part.ready().catch(() => {});
