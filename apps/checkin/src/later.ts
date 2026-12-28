/// <reference types="vite/client" />
// What Check-in reads after its first screen: the feed opens without the calendar, the goals and the other pages, which are
// read soon after.
import { laterPart } from "@mini/kit";

export const CalendarPage = laterPart(() => import("./CalendarPage").then((m) => m.CalendarPage), { soon: true });
export const CheckPanel = laterPart(() => import("./CheckPanel").then((m) => m.CheckPanel), { soon: true });
export const SharePage = laterPart(() => import("./SharePage").then((m) => m.SharePage), { soon: true });
export const HighlightsPage = laterPart(() => import("./HighlightsPage").then((m) => m.HighlightsPage));
export const GoalsPage = laterPart(() => import("./GoalsPage").then((m) => m.GoalsPage), { soon: true });
export const MeetPick = laterPart(() => import("./MeetPick").then((m) => m.MeetPick));
export const HandoverEdit = laterPart(() => import("./HandoverEdit").then((m) => m.HandoverEdit));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CalendarPage, CheckPanel, SharePage, HighlightsPage, GoalsPage, MeetPick, HandoverEdit]) await part.ready().catch(() => {});
