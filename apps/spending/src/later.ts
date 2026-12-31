/// <reference types="vite/client" />
// What Spending reads after its first screen: the month opens without the insights, the budgets and the entry form, which
// are read soon after.
import { laterPart } from "@mini/kit";

export const BudgetsView = laterPart(() => import("./BudgetsView").then((m) => m.BudgetsView), { soon: true });
export const EntryForm = laterPart(() => import("./EntryForm").then((m) => m.EntryForm), { soon: true });
export const InsightsView = laterPart(() => import("./InsightsView").then((m) => m.InsightsView), { soon: true });

export const CategoriesDialog = laterPart(() => import("./BookDialogs").then((m) => m.CategoriesDialog));
export const CurrencyDialog = laterPart(() => import("./BookDialogs").then((m) => m.CurrencyDialog));
export const ImportDialog = laterPart(() => import("./ImportDialog").then((m) => m.ImportDialog));
export const MoneyInDialog = laterPart(() => import("./MoneyInDialog").then((m) => m.MoneyInDialog));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CategoriesDialog, CurrencyDialog, BudgetsView, EntryForm, ImportDialog, InsightsView, MoneyInDialog]) await part.ready().catch(() => {});
