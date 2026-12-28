/// <reference types="vite/client" />
// What Recipes reads after its first screen: the editor, a recipe's page and its routine soon after the list is up, and the
// less used sheets when they are asked for.
import { laterPart } from "@mini/kit";

export const Detail = laterPart(() => import("./ui/Detail").then((m) => m.Detail), { soon: true });
export const Editor = laterPart(() => import("./ui/Editor").then((m) => m.Editor), { soon: true });
export const SharedTab = laterPart(() => import("./ui/Team").then((m) => m.SharedTab), { soon: true });
export const RoutineSheet = laterPart(() => import("./ui/RoutineSheet").then((m) => m.RoutineSheet), { soon: true });
export const Week = laterPart(() => import("./ui/Week").then((m) => m.Week), { soon: true });

export const PickForSeveral = laterPart(() => import("./ui/PickForSeveral").then((m) => m.PickForSeveral));
export const ChooseRecipe = laterPart(() => import("./ui/ChooseRecipe").then((m) => m.ChooseRecipe));
export const HeartbeatSheet = laterPart(() => import("./ui/Heartbeat").then((m) => m.HeartbeatSheet));
export const AskSheet = laterPart(() => import("./ui/Asks").then((m) => m.AskSheet));
export const ResultSheet = laterPart(() => import("./ui/Results").then((m) => m.ResultSheet));
export const ShareResultDialog = laterPart(() => import("./ui/Results").then((m) => m.ShareResultDialog));
export const TeamSheet = laterPart(() => import("./ui/Team").then((m) => m.TeamSheet));
export const AnswerSheet = laterPart(() => import("./ui/RunQuestion").then((m) => m.AnswerSheet));
export const RecentlyDeleted = laterPart(() => import("./ui/RecentlyDeleted").then((m) => m.RecentlyDeleted));
export const SetUpWeek = laterPart(() => import("./ui/SetUpWeek").then((m) => m.SetUpWeek));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [Detail, Editor, PickForSeveral, ChooseRecipe, HeartbeatSheet, AskSheet, ResultSheet, ShareResultDialog, SharedTab, TeamSheet, RoutineSheet, Week, AnswerSheet, RecentlyDeleted, SetUpWeek]) await part.ready().catch(() => {});
