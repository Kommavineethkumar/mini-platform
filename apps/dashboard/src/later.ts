/// <reference types="vite/client" />
// What Dashboard reads after its first screen: the preview of a card to add, when it is shown.
import { laterPart } from "@mini/kit";

export const CatalogPreview = laterPart(() => import("./ui/Catalog").then((m) => m.CatalogPreview));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [CatalogPreview]) await part.ready().catch(() => {});
