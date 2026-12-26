/// <reference types="vite/client" />
// The page of one part is read when it is opened, not with System Monitor's first screen.
import { laterPart, partsReady } from "@mini/kit";

export const PartPage = laterPart(() => import("./PartPage").then((m) => m.PartPage), { soon: true });

// Tests open it and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(PartPage);
