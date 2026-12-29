/// <reference types="vite/client" />
// What Notes reads after its first screen: the list and the note open without the journal, the map, comments and the other
// panels, which are read soon after or when they are asked for.
import { laterPart } from "@mini/kit";

export const LargePicture = laterPart(() => import("./pictures/PictureViews").then((m) => m.LargePicture));
export const Recorder = laterPart(() => import("./recordings/Recorder").then((m) => m.Recorder));
export const HistoryPanel = laterPart(() => import("./ui/NoteHistory").then((m) => m.HistoryPanel));
export const GatherList = laterPart(() => import("./gather/GatherList").then((m) => m.GatherList));
export const KeysDialog = laterPart(() => import("./ui/KeysDialog").then((m) => m.KeysDialog));
export const RewindLookPanel = laterPart(() => import("./RewindLookPanel").then((m) => m.RewindLookPanel));
export const FindBar = laterPart(() => import("./find/FindBar").then((m) => m.FindBar), { soon: true });
export const CommentsPanel = laterPart(() => import("./comments/CommentsPanel").then((m) => m.CommentsPanel), { soon: true });
export const LinkField = laterPart(() => import("./format/LinkField").then((m) => m.LinkField));
export const AskSheet = laterPart(() => import("./reads/ReadsView").then((m) => m.AskSheet));
export const WhoRead = laterPart(() => import("./reads/ReadsView").then((m) => m.WhoRead));
export const SharedVersion = laterPart(() => import("./past/SharedVersion").then((m) => m.SharedVersion));
export const ReadingTableCard = laterPart(() => import("./readtable/ReadingTableCard").then((m) => m.ReadingTableCard));
export const CalmMode = laterPart(() => import("./calm/CalmMode").then((m) => m.CalmMode));
export const SupportList = laterPart(() => import("./support/SupportList").then((m) => m.SupportList));
export const MakeSheet = laterPart(() => import("./templates/Sheets").then((m) => m.MakeSheet));
export const ManageSheet = laterPart(() => import("./templates/Sheets").then((m) => m.ManageSheet));
export const RunBlock = laterPart(() => import("./runs/RunBlock").then((m) => m.RunBlock), { soon: true });
export const SharedNoteChanges = laterPart(() => import("./ui/SharedNoteChanges").then((m) => m.SharedNoteChanges));
export const JournalPage = laterPart(() => import("./today/JournalPage").then((m) => m.JournalPage), { soon: true });
export const BackSheet = laterPart(() => import("./bringback/BackSheet").then((m) => m.BackSheet));
export const TagPicker = laterPart(() => import("./picknotes/TagPicker").then((m) => m.TagPicker));
export const PublishPage = laterPart(() => import("./ui/PublishPage").then((m) => m.PublishPage));
export const TodoPage = laterPart(() => import("./todos/TodoPage").then((m) => m.TodoPage), { soon: true });
export const AskPage = laterPart(() => import("./ask/AskPage").then((m) => m.AskPage));
export const ConnectionsPage = laterPart(() => import("./connections/ConnectionsPage").then((m) => m.ConnectionsPage), { soon: true });
export const LookPanel = laterPart(() => import("./look/LookPanel").then((m) => m.LookPanel));
export const ShelfDetail = laterPart(() => import("./shelf/ShelfDetail").then((m) => m.ShelfDetail));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [SharedNoteChanges, PublishPage, ShelfDetail, AskPage, BackSheet, CalmMode, ConnectionsPage, LinkField, GatherList, LookPanel, TagPicker, LargePicture, ReadingTableCard, Recorder, SupportList, MakeSheet, ManageSheet, JournalPage, TodoPage, KeysDialog, RewindLookPanel, FindBar, CommentsPanel, AskSheet, WhoRead, SharedVersion, HistoryPanel, RunBlock]) await part.ready().catch(() => {});
