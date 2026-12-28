/// <reference types="vite/client" />
// What Focus reads after its first screen: the session room and the plan of blocks, soon after it opens.
import { laterPart } from "@mini/kit";

export const BlockPlanList = laterPart(() => import("./BlockPlanView").then((m) => m.BlockPlanList), { soon: true });
export const InFocusView = laterPart(() => import("./InFocusView").then((m) => m.InFocusView), { soon: true });

export const FixEndForm = laterPart(() => import("./FixEnd").then((m) => m.FixEndForm));
export const LineToNote = laterPart(() => import("./LineToNote").then((m) => m.LineToNote));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [BlockPlanList, FixEndForm, LineToNote, InFocusView]) await part.ready().catch(() => {});
