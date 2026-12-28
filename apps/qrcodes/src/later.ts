/// <reference types="vite/client" />
// What QR codes reads after its first screen: reading a code from a picture, when it is asked for.
import { laterPart } from "@mini/kit";

export const ReadDialog = laterPart(() => import("./ReadDialog").then((m) => m.ReadDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [ReadDialog]) await part.ready().catch(() => {});
