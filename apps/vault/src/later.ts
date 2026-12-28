/// <reference types="vite/client" />
// What Vault reads after its first screen: adding a code, when it is asked for.
import { laterPart } from "@mini/kit";

export const AddCode = laterPart(() => import("./AddCode").then((m) => m.AddCode), { soon: true });

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [AddCode]) await part.ready().catch(() => {});
