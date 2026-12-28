/// <reference types="vite/client" />
// What Vehicles reads after its first screen: the forms soon after it opens, and importing and the costs when they are asked
// for.
import { laterPart } from "@mini/kit";

export const FillForm = laterPart(() => import("./dialogs").then((m) => m.FillForm), { soon: true });
export const WorkForm = laterPart(() => import("./dialogs").then((m) => m.WorkForm), { soon: true });

export const CostsDialog = laterPart(() => import("./CostsDialog").then((m) => m.CostsDialog));
export const PaperForm = laterPart(() => import("./dialogs").then((m) => m.PaperForm));
export const VehicleForm = laterPart(() => import("./dialogs").then((m) => m.VehicleForm));
export const ImportVehicle = laterPart(() => import("./ImportVehicle").then((m) => m.ImportVehicle));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CostsDialog, FillForm, PaperForm, VehicleForm, WorkForm, ImportVehicle]) await part.ready().catch(() => {});
