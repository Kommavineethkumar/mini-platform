/// <reference types="vite/client" />
// What Countdowns reads after its first screen: the list opens without a countdown's own page and form, which are read soon
// after.
import { laterPart } from "@mini/kit";

export const CountdownForm = laterPart(() => import("./CountdownForm").then((m) => m.CountdownForm), { soon: true });
export const CountdownPage = laterPart(() => import("./CountdownPage").then((m) => m.CountdownPage), { soon: true });

export const YearView = laterPart(() => import("./YearView").then((m) => m.YearView));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CountdownForm, CountdownPage, YearView]) await part.ready().catch(() => {});
