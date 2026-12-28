/// <reference types="vite/client" />
// What Bills reads after its first screen: the list opens without a bill's own page and form, which are read soon after, and
// the less used dialogs when they are asked for.
import { laterPart } from "@mini/kit";

export const BillForm = laterPart(() => import("./BillForm").then((m) => m.BillForm), { soon: true });
export const BillPage = laterPart(() => import("./BillPage").then((m) => m.BillPage), { soon: true });
export const CalendarView = laterPart(() => import("./CalendarView").then((m) => m.CalendarView), { soon: true });
export const TeamPage = laterPart(() => import("./TeamPage").then((m) => m.TeamPage), { soon: true });

export const ImportBills = laterPart(() => import("./ImportBills").then((m) => m.ImportBills));
export const PaydayDialog = laterPart(() => import("./PaydayDialog").then((m) => m.PaydayDialog));
export const TeamDialog = laterPart(() => import("./TeamDialog").then((m) => m.TeamDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [BillForm, BillPage, CalendarView, ImportBills, PaydayDialog, TeamDialog, TeamPage]) await part.ready().catch(() => {});
