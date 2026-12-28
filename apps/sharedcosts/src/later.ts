/// <reference types="vite/client" />
// What Shared costs reads after its first screen: a group, its cost form and its insights soon after the list is up, and the
// less used dialogs when they are asked for.
import { laterPart } from "@mini/kit";

export const CostForm = laterPart(() => import("./CostForm").then((m) => m.CostForm), { soon: true });
export const GroupPage = laterPart(() => import("./GroupPage").then((m) => m.GroupPage), { soon: true });
export const InsightsPage = laterPart(() => import("./InsightsPage").then((m) => m.InsightsPage), { soon: true });
export const PaymentForm = laterPart(() => import("./PaymentForm").then((m) => m.PaymentForm), { soon: true });

export const DeletedCosts = laterPart(() => import("./DeletedCosts").then((m) => m.DeletedCosts));
export const BudgetDialog = laterPart(() => import("./BudgetDialog").then((m) => m.BudgetDialog));
export const DayDialog = laterPart(() => import("./GroupDialogs").then((m) => m.DayDialog));
export const EditGroupDialog = laterPart(() => import("./GroupDialogs").then((m) => m.EditGroupDialog));
export const NewGroupDialog = laterPart(() => import("./GroupDialogs").then((m) => m.NewGroupDialog));
export const PeopleDialog = laterPart(() => import("./GroupDialogs").then((m) => m.PeopleDialog));
export const ImportCosts = laterPart(() => import("./ImportCosts").then((m) => m.ImportCosts));
export const EntryDialog = laterPart(() => import("./InfoDialogs").then((m) => m.EntryDialog));
export const ExplainDialog = laterPart(() => import("./InfoDialogs").then((m) => m.ExplainDialog));
export const SummaryDialog = laterPart(() => import("./InfoDialogs").then((m) => m.SummaryDialog));
export const AskDialog = laterPart(() => import("./Questions").then((m) => m.AskDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CostForm, DeletedCosts, BudgetDialog, DayDialog, EditGroupDialog, NewGroupDialog, PeopleDialog, GroupPage, ImportCosts, InsightsPage, EntryDialog, ExplainDialog, SummaryDialog, AskDialog, PaymentForm]) await part.ready().catch(() => {});
