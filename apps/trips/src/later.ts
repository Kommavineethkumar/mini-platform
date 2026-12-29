/// <reference types="vite/client" />
// What Trips reads after its first screen: the list opens without a trip's own page, which is read soon after.
import { laterPart } from "@mini/kit";

export const PageBooking = laterPart(() => import("./PageBooking").then((m) => m.PageBooking));
export const TripForm = laterPart(() => import("./dialogs").then((m) => m.TripForm), { soon: true });
export const DeletedTrips = laterPart(() => import("./dialogs").then((m) => m.DeletedTrips));
export const ImportTrip = laterPart(() => import("./ImportTrip").then((m) => m.ImportTrip));
export const TripPage = laterPart(() => import("./TripPage").then((m) => m.TripPage), { soon: true });

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [PageBooking, DeletedTrips, TripForm, ImportTrip, TripPage]) await part.ready().catch(() => {});
