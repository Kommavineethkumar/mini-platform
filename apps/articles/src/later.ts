/// <reference types="vite/client" />
// What Articles reads after its first screen: the list opens without the reading page, which is read soon after.
import { laterPart } from "@mini/kit";

export const ArticlePane = laterPart(() => import("./ui/ArticlePane").then((m) => m.ArticlePane), { soon: true });
export const HighlightsPage = laterPart(() => import("./ui/HighlightsPage").then((m) => m.HighlightsPage), { soon: true });
export const SitePage = laterPart(() => import("./ui/SitesTab").then((m) => m.SitePage), { soon: true });
export const TeamPage = laterPart(() => import("./ui/TeamReading").then((m) => m.TeamPage), { soon: true });

export const AddDialog = laterPart(() => import("./ui/AddDialog").then((m) => m.AddDialog));
export const BringDialog = laterPart(() => import("./ui/BringDialog").then((m) => m.BringDialog));
export const Fewer = laterPart(() => import("./ui/Fewer").then((m) => m.Fewer));
export const TopicsDialog = laterPart(() => import("./ui/topics/TopicsDialog").then((m) => m.TopicsDialog));
export const ShortVersion = laterPart(() => import("./ui/ShortVersion").then((m) => m.ShortVersion));
export const WordsPage = laterPart(() => import("./ui/WordsPage").then((m) => m.WordsPage));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [AddDialog, ArticlePane, BringDialog, HighlightsPage, Fewer, TopicsDialog, ShortVersion, SitePage, TeamPage, WordsPage]) await part.ready().catch(() => {});
