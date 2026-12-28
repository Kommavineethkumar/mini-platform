/// <reference types="vite/client" />
// What Files reads after its first screen: the sheets and the look into a zip, which most openings never show.
import { laterPart, partsReady } from "@mini/kit";

export const CopiesSheet = laterPart(() => import("./copies/CopiesSheet").then((m) => m.CopiesSheet));
export const PapersSheet = laterPart(() => import("./papers/PapersSheet").then((m) => m.PapersSheet));
export const ReadySheet = laterPart(() => import("./sendready/ReadySheet").then((m) => m.ReadySheet));
export const ZipView = laterPart(() => import("./zip/ZipView").then((m) => m.ZipView));

// Tests open one and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(CopiesSheet, PapersSheet, ReadySheet, ZipView);
