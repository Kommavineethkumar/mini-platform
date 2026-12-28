/// <reference types="vite/client" />
// What Belongings reads after its first screen: the list opens without a thing's own page and form, which are read soon
// after, and the less used dialogs when they are asked for.
import { laterPart } from "@mini/kit";

export const SharedList = laterPart(() => import("./SharedList").then((m) => m.SharedList), { soon: true });
export const SharedPage = laterPart(() => import("./SharedPage").then((m) => m.SharedPage), { soon: true });
export const ThingForm = laterPart(() => import("./ThingForm").then((m) => m.ThingForm), { soon: true });
export const ThingPage = laterPart(() => import("./ThingPage").then((m) => m.ThingPage), { soon: true });

export const CurrencyDialog = laterPart(() => import("./dialogs").then((m) => m.CurrencyDialog));
export const DeletedDialog = laterPart(() => import("./dialogs").then((m) => m.DeletedDialog));
export const InsuranceDialog = laterPart(() => import("./dialogs").then((m) => m.InsuranceDialog));
export const LendDialog = laterPart(() => import("./dialogs").then((m) => m.LendDialog));
export const MorningDialog = laterPart(() => import("./dialogs").then((m) => m.MorningDialog));
export const PricesDialog = laterPart(() => import("./dialogs").then((m) => m.PricesDialog));
export const ImportDialog = laterPart(() => import("./ImportDialog").then((m) => m.ImportDialog));
export const AskDialog = laterPart(() => import("./SharedDialogs").then((m) => m.AskDialog));
export const BookDialog = laterPart(() => import("./SharedDialogs").then((m) => m.BookDialog));
export const BrokenDialog = laterPart(() => import("./SharedDialogs").then((m) => m.BrokenDialog));
export const CareDialog = laterPart(() => import("./SharedDialogs").then((m) => m.CareDialog));
export const CheckDialog = laterPart(() => import("./SharedDialogs").then((m) => m.CheckDialog));
export const DayDialog = laterPart(() => import("./SharedDialogs").then((m) => m.DayDialog));
export const GoesDialog = laterPart(() => import("./SharedDialogs").then((m) => m.GoesDialog));
export const RecallDialog = laterPart(() => import("./SharedDialogs").then((m) => m.RecallDialog));
export const StepBackDialog = laterPart(() => import("./SharedDialogs").then((m) => m.StepBackDialog));
export const TellDialog = laterPart(() => import("./SharedDialogs").then((m) => m.TellDialog));
export const WantDialog = laterPart(() => import("./SharedDialogs").then((m) => m.WantDialog));
export const MoveDialog = laterPart(() => import("./Places").then((m) => m.MoveDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CurrencyDialog, DeletedDialog, InsuranceDialog, LendDialog, MorningDialog, PricesDialog, ImportDialog, AskDialog, BookDialog, BrokenDialog, CareDialog, CheckDialog, DayDialog, GoesDialog, RecallDialog, StepBackDialog, TellDialog, WantDialog, MoveDialog, SharedList, SharedPage, ThingForm, ThingPage]) await part.ready().catch(() => {});
