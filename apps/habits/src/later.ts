/// <reference types="vite/client" />
// What Habits reads after its first screen: today opens without a habit's own page, its form and the insights, which are
// read soon after.
import { laterPart } from "@mini/kit";

export const HabitForm = laterPart(() => import("./HabitForm").then((m) => m.HabitForm), { soon: true });
export const HabitPage = laterPart(() => import("./HabitPage").then((m) => m.HabitPage), { soon: true });
export const InsightsPage = laterPart(() => import("./InsightsPage").then((m) => m.InsightsPage), { soon: true });

export const DaysOffDialog = laterPart(() => import("./DaysOffDialog").then((m) => m.DaysOffDialog));
export const ImportHabits = laterPart(() => import("./ImportHabits").then((m) => m.ImportHabits));
export const MeetDialog = laterPart(() => import("./MeetView").then((m) => m.MeetDialog));
export const AwayDialog = laterPart(() => import("./TogetherView").then((m) => m.AwayDialog));
export const EndDialog = laterPart(() => import("./TogetherView").then((m) => m.EndDialog));
export const GoalDialog = laterPart(() => import("./TogetherView").then((m) => m.GoalDialog));
export const KeepDialog = laterPart(() => import("./TogetherView").then((m) => m.KeepDialog));
export const SayDialog = laterPart(() => import("./TogetherView").then((m) => m.SayDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [DaysOffDialog, HabitForm, HabitPage, InsightsPage, ImportHabits, MeetDialog, AwayDialog, EndDialog, GoalDialog, KeepDialog, SayDialog]) await part.ready().catch(() => {});
