/// <reference types="vite/client" />
// What Board reads after its first screen: the tasks open without the plan review, sharing and the other panels, which are
// read soon after or when they are asked for.
import { laterPart } from "@mini/kit";

export const AssignedAgentPlanReview = laterPart(() => import("./AssignedAgentPlanReview").then((m) => m.AssignedAgentPlanReview), { soon: true });
export const BoardMentions = laterPart(() => import("./Collaboration").then((m) => m.BoardMentions));
export const LaneBoard = laterPart(() => import("./LaneBoard").then((m) => m.LaneBoard), { soon: true });
export const DisplayMenu = laterPart(() => import("./DisplayMenu").then((m) => m.DisplayMenu));
export const PeriodPick = laterPart(() => import("./PeriodParts").then((m) => m.PeriodPick), { soon: true });
export const ShareDialog = laterPart(() => import("./Overlays").then((m) => m.ShareDialog));
export const ShortcutsDialog = laterPart(() => import("./Overlays").then((m) => m.ShortcutsDialog));
export const RoundList = laterPart(() => import("./ComesRoundView").then((m) => m.RoundList));
export const RoundNotice = laterPart(() => import("./ComesRoundView").then((m) => m.RoundNotice));
export const RoundSetting = laterPart(() => import("./ComesRoundView").then((m) => m.RoundSetting));
export const SelectBar = laterPart(() => import("./SelectBar").then((m) => m.SelectBar), { soon: true });
export const LinkedWork = laterPart(() => import("./WorkLinks").then((m) => m.LinkedWork));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [AssignedAgentPlanReview, BoardMentions, LaneBoard, DisplayMenu, PeriodPick, ShareDialog, ShortcutsDialog, RoundList, RoundNotice, RoundSetting, SelectBar, LinkedWork]) await part.ready().catch(() => {});
