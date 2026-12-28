/// <reference types="vite/client" />
// The row of Dashboard widgets on the new tab page. It asks the Dashboard before it has anything to show, so the page opens without
// it and it is read when that page is first drawn. Apart from later.ts, which itself reads the file of the pages.
import { laterPart } from "@mini/kit";

export const StartWidgets = laterPart(() => import("./StartWidgets").then((m) => m.StartWidgets));

if (import.meta.env.MODE === "test") await StartWidgets.ready(); // tests draw it and look at once; left out of the build
