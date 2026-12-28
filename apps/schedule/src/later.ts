/// <reference types="vite/client" />
// What Schedule reads after its first screen: the event dialog and the other views soon after it opens, and the less used
// dialogs when they are asked for.
import { laterPart } from "@mini/kit";

export const EventDialog = laterPart(() => import("./EventDialog").then((m) => m.EventDialog), { soon: true });
export const River = laterPart(() => import("./RiverView").then((m) => m.River), { soon: true });
export const MonthGrid = laterPart(() => import("./MonthGrid").then((m) => m.MonthGrid), { soon: true });
export const YearView = laterPart(() => import("./YearView").then((m) => m.YearView), { soon: true });
export const TalkAbout = laterPart(() => import("./TalkView").then((m) => m.TalkAbout), { soon: true });
export const TurnsAbout = laterPart(() => import("./TurnsView").then((m) => m.TurnsAbout), { soon: true });
export const SeveralEvents = laterPart(() => import("./SeveralEvents").then((m) => m.SeveralEvents), { soon: true });

export const LabelsDialog = laterPart(() => import("./LabelViews").then((m) => m.LabelsDialog));
export const WorkHoursDialog = laterPart(() => import("./WorkHoursDialog").then((m) => m.WorkHoursDialog));
export const KeptDialog = laterPart(() => import("./KeptView").then((m) => m.KeptDialog));
export const DayTogether = laterPart(() => import("./DayTogether").then((m) => m.DayTogether));
export const ShareFreeDialog = laterPart(() => import("./ShareFreeDialog").then((m) => m.ShareFreeDialog));
export const RepeatWeekDialog = laterPart(() => import("./RepeatWeekDialog").then((m) => m.RepeatWeekDialog));
export const WeekTextDialog = laterPart(() => import("./WeekTextDialog").then((m) => m.WeekTextDialog));
export const WeekWentDialog = laterPart(() => import("./WeekWentDialog").then((m) => m.WeekWentDialog));
export const NextStepsDialog = laterPart(() => import("./NextStepsDialog").then((m) => m.NextStepsDialog));
export const MeetingStepsDialog = laterPart(() => import("./MeetingStepsDialog").then((m) => m.MeetingStepsDialog));
export const CatchUpDialog = laterPart(() => import("./CatchUpDialog").then((m) => m.CatchUpDialog));
export const UsualDialog = laterPart(() => import("./RemindLine").then((m) => m.UsualDialog));
export const PickDialog = laterPart(() => import("./PickEvents").then((m) => m.PickDialog));
export const PrintDialog = laterPart(() => import("./PrintDialog").then((m) => m.PrintDialog));
export const WhoIsComing = laterPart(() => import("./RepliesView").then((m) => m.WhoIsComing));
export const AskTimesDialog = laterPart(() => import("./WhichTimeView").then((m) => m.AskTimesDialog));
export const WhichTimeDialog = laterPart(() => import("./WhichTimeView").then((m) => m.WhichTimeDialog));
export const TemplatesDialog = laterPart(() => import("./TemplatesDialog").then((m) => m.TemplatesDialog));
export const DeletedDialog = laterPart(() => import("./DeletedDialog").then((m) => m.DeletedDialog));
export const ReadyForDialog = laterPart(() => import("./ReadyForDialog").then((m) => m.ReadyForDialog));
export const AppDatesDialog = laterPart(() => import("./AppDatesDialog").then((m) => m.AppDatesDialog));
export const MoveDateDialog = laterPart(() => import("./MoveDateDialog").then((m) => m.MoveDateDialog));
export const ImportDialog = laterPart(() => import("./ImportDialog").then((m) => m.ImportDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [EventDialog, LabelsDialog, WorkHoursDialog, River, KeptDialog, DayTogether, ShareFreeDialog, RepeatWeekDialog, WeekTextDialog, WeekWentDialog, NextStepsDialog, MeetingStepsDialog, CatchUpDialog, UsualDialog, PickDialog, PrintDialog, MonthGrid, YearView, WhoIsComing, AskTimesDialog, WhichTimeDialog, TemplatesDialog, DeletedDialog, TalkAbout, TurnsAbout, ReadyForDialog, SeveralEvents, AppDatesDialog, MoveDateDialog, ImportDialog]) await part.ready().catch(() => {});
