/// <reference types="vite/client" />
// What Text tools reads after its first screen: comparing two texts, soon after it opens.
import { laterPart } from "@mini/kit";

export const CompareView = laterPart(() => import("./CompareView").then((m) => m.CompareView), { soon: true });

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CompareView]) await part.ready().catch(() => {});
