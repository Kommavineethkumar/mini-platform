/// <reference types="vite/client" />
// What Cookbook reads after its first screen: the dishes open without cooking, the week and the shopping, which are read
// soon after.
import { laterPart } from "@mini/kit";

export const CookView = laterPart(() => import("./CookView").then((m) => m.CookView), { soon: true });
export const DishForm = laterPart(() => import("./DishForm").then((m) => m.DishForm), { soon: true });
export const DishPage = laterPart(() => import("./DishPage").then((m) => m.DishPage), { soon: true });
export const PantryPage = laterPart(() => import("./PantryPage").then((m) => m.PantryPage), { soon: true });
export const PlanDialog = laterPart(() => import("./PlanDialog").then((m) => m.PlanDialog), { soon: true });
export const ShoppingTab = laterPart(() => import("./ShoppingTab").then((m) => m.ShoppingTab), { soon: true });
export const WeekTab = laterPart(() => import("./WeekTab").then((m) => m.WeekTab), { soon: true });

export const CookedPage = laterPart(() => import("./CookedPage").then((m) => m.CookedPage));
export const ShareDishesDialog = laterPart(() => import("./DishesTab").then((m) => m.ShareDishesDialog));
export const ExportDialog = laterPart(() => import("./ExportDialog").then((m) => m.ExportDialog));
export const ImportDialog = laterPart(() => import("./ImportDialog").then((m) => m.ImportDialog));
export const SharedDish = laterPart(() => import("./SharedDish").then((m) => m.SharedDish));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CookedPage, CookView, ShareDishesDialog, DishForm, DishPage, ExportDialog, ImportDialog, PantryPage, PlanDialog, SharedDish, ShoppingTab, WeekTab]) await part.ready().catch(() => {});
