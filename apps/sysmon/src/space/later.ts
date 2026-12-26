/// <reference types="vite/client" />
// The disk space map is read when it is opened, not with System Monitor's first screen.
import { laterPart, partsReady } from "@mini/kit";

export const SpacePage = laterPart(() => import("./SpacePage").then((m) => m.SpacePage), { soon: true });

// Tests open it and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(SpacePage);
