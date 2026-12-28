/// <reference types="vite/client" />
// What Capital reads after its first screen: today opens without the other tabs and the planners, which are read soon after.
import { laterPart } from "@mini/kit";

export const AgentQueueView = laterPart(() => import("./AgentQueueView").then((m) => m.AgentQueueView), { soon: true });
export const BacklogView = laterPart(() => import("./BacklogView").then((m) => m.BacklogView), { soon: true });
export const BackupView = laterPart(() => import("./BackupView").then((m) => m.BackupView), { soon: true });
export const PatternsView = laterPart(() => import("./PatternsView").then((m) => m.PatternsView), { soon: true });
export const MonthsPage = laterPart(() => import("./months/MonthsPage").then((m) => m.MonthsPage), { soon: true });
export const WeekView = laterPart(() => import("./WeekView").then((m) => m.WeekView), { soon: true });
export const ReviewPage = laterPart(() => import("./review/ReviewPage").then((m) => m.ReviewPage));
export const AddHours = laterPart(() => import("./projects/AddHours").then((m) => m.AddHours));
export const ProjectForm = laterPart(() => import("./projects/ProjectForm").then((m) => m.ProjectForm));
export const ProjectPage = laterPart(() => import("./projects/ProjectPage").then((m) => m.ProjectPage));
export const FillHours = laterPart(() => import("./FillHours").then((m) => m.FillHours));
export const PlanDayPanel = laterPart(() => import("./PlanDayPanel").then((m) => m.PlanDayPanel), { soon: true });
export const RepeatForm = laterPart(() => import("./usual/RepeatForm").then((m) => m.RepeatForm));
export const UsualDays = laterPart(() => import("./usual/UsualDays").then((m) => m.UsualDays));
export const PlanWeek = laterPart(() => import("./planweek/PlanWeek").then((m) => m.PlanWeek), { soon: true });
export const WantedHours = laterPart(() => import("./WantedHours").then((m) => m.WantedHours), { soon: true });
export const WorkPage = laterPart(() => import("./work/WorkPage").then((m) => m.WorkPage), { soon: true });

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [AgentQueueView, BacklogView, BackupView, PatternsView, MonthsPage, ReviewPage, AddHours, ProjectForm, WantedHours, WorkPage, FillHours, PlanDayPanel, WeekView, RepeatForm, UsualDays, PlanWeek, ProjectPage]) await part.ready().catch(() => {});
