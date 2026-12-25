/// <reference types="vite/client" />
// What Creative reads after its first screen: the list opens without the session's code, which is most of the app. It is read
// soon after, so going in to a session is as quick as before.
import { laterPart, partsReady } from "@mini/kit";

export const Session = laterPart(() => import("./Session").then((m) => m.Session), { soon: true });

// Tests draw a session and look at once. Left out of the build.
if (import.meta.env.MODE === "test") await partsReady(Session);
