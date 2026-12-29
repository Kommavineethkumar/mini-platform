/// <reference types="vite/client" />
// What Tables reads after its first screen: a row's panel, the work menus, the team's tables and charts soon after, and
// bringing in, sending out and tidying when they are asked for.
import { laterPart } from "@mini/kit";

export const TidyPanel = laterPart(() => import("./Tidy").then((m) => m.TidyPanel));
export const Card = laterPart(() => import("./views/charts/Card").then((m) => m.Card), { soon: true });
export const NameView = laterPart(() => import("./views/SavedMenu").then((m) => m.NameView));
export const SavedPage = laterPart(() => import("./views/SavedMenu").then((m) => m.SavedPage));
export const Bring = laterPart(() => import("./Bring").then((m) => m.Bring));
export const PasteDialog = laterPart(() => import("./Making").then((m) => m.PasteDialog));
export const AppsViewSetup = laterPart(() => import("./AppsViewSetup").then((m) => m.AppsViewSetup));
export const AppsView = laterPart(() => import("./AppsView").then((m) => m.AppsView), { soon: true });
export const RowPanel = laterPart(() => import("./row/Panel").then((m) => m.RowPanel), { soon: true });
export const OutDialog = laterPart(() => import("./out/Out").then((m) => m.OutDialog));
export const TeamTable = laterPart(() => import("./TeamTable").then((m) => m.TeamTable), { soon: true });
export const AddMenu = laterPart(() => import("./Working").then((m) => m.AddMenu), { soon: true });
export const WorkDialog = laterPart(() => import("./Working").then((m) => m.WorkDialog), { soon: true });

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [Bring, PasteDialog, AppsView, AppsViewSetup, RowPanel, OutDialog, TeamTable, TidyPanel, AddMenu, WorkDialog, NameView, SavedPage, Card]) await part.ready().catch(() => {});
