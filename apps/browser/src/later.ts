/// <reference types="vite/client" />
// What Browser reads after its first screen: the window opens without the bookmarks, history and other pages, which are read
// soon after or when they are asked for.
import { laterPart } from "@mini/kit";

export const FindInTabs = laterPart(() => import("./ui/FindInTabs").then((m) => m.FindInTabs));
export const BookmarkDialog = laterPart(() => import("./ui/BookmarkDialog").then((m) => m.BookmarkDialog), { soon: true });
export const BookmarksPage = laterPart(() => import("./ui/Pages").then((m) => m.BookmarksPage), { soon: true });
export const HistoryPage = laterPart(() => import("./ui/Pages").then((m) => m.HistoryPage), { soon: true });
export const XraySection = laterPart(() => import("./ui/XraySection").then((m) => m.XraySection));
export const AgentStorageView = laterPart(() => import("./ui/AgentStorageView").then((m) => m.AgentStorageView));
export const CutQuick = laterPart(() => import("./ui/CutQuick").then((m) => m.CutQuick));
export const LoginOfferPanel = laterPart(() => import("./ui/LoginOffer").then((m) => m.LoginOfferPanel));
export const AuthDialog = laterPart(() => import("./ui/Prompts").then((m) => m.AuthDialog));
export const PageDialog = laterPart(() => import("./ui/Prompts").then((m) => m.PageDialog));
export const FailedNote = laterPart(() => import("./ui/PageNotes").then((m) => m.FailedNote));
export const RenameTabDialog = laterPart(() => import("./ui/RenameTabDialog").then((m) => m.RenameTabDialog));
export const EngineItems = laterPart(() => import("./ui/EngineControl").then((m) => m.EngineItems), { soon: true });
export const LookAgainLinksPanel = laterPart(() => import("./ui/LookAgainLinks").then((m) => m.LookAgainLinksPanel));
export const PageContextMenu = laterPart(() => import("./ui/PageContextMenu").then((m) => m.PageContextMenu), { soon: true });
export const HandsLayer = laterPart(() => import("./ui/HandsLayer").then((m) => m.HandsLayer));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [FindInTabs, BookmarkDialog, BookmarksPage, HistoryPage, XraySection, AgentStorageView, CutQuick, AuthDialog, PageDialog, FailedNote, LoginOfferPanel, EngineItems, LookAgainLinksPanel, PageContextMenu, HandsLayer, RenameTabDialog]) await part.ready().catch(() => {});
