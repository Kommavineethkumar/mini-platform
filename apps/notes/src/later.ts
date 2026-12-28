/// <reference types="vite/client" />
// What Notes reads after its first screen: the pages that open in place of a note, which most openings never show.
import { laterPart, partsReady } from "@mini/kit";

export const ConnectionsPage = laterPart(() => import("./connections/ConnectionsPage").then((m) => m.ConnectionsPage));
export const JournalPage = laterPart(() => import("./today/JournalPage").then((m) => m.JournalPage));

// Tests open one and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(ConnectionsPage, JournalPage);
