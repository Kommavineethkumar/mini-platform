/// <reference types="vite/client" />
// What Schedule reads after its first screen: dialogs that most openings never show.
import { laterPart, partsReady } from "@mini/kit";

export const PrintDialog = laterPart(() => import("./PrintDialog").then((m) => m.PrintDialog));
export const TemplatesDialog = laterPart(() => import("./TemplatesDialog").then((m) => m.TemplatesDialog));
export const WeekWentDialog = laterPart(() => import("./WeekWentDialog").then((m) => m.WeekWentDialog));

// Tests open one and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(PrintDialog, TemplatesDialog, WeekWentDialog);
