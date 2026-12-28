/// <reference types="vite/client" />
// What Agent's window reads after its first screen: the chat opens without the replay, the looks and the panels beside it,
// which are read soon after or when they are asked for.
import { laterPart } from "@mini/kit";

export const SideChat = laterPart(() => import("./ui/SideChat").then((m) => m.SideChat), { soon: true });
export const FindInChat = laterPart(() => import("./ui/FindInChat").then((m) => m.FindInChat), { soon: true });
export const MemoryPop = laterPart(() => import("./ui/ChatMemory").then((m) => m.MemoryPop), { soon: true });

export const LookSheet = laterPart(() => import("./ui/bots/Looks").then((m) => m.LookSheet));
export const LookPanel = laterPart(() => import("./ui/LookPanel").then((m) => m.LookPanel));
export const CheckpointPicker = laterPart(() => import("./ui/Checkpoints").then((m) => m.CheckpointPicker));
export const ReplayBranchPeek = laterPart(() => import("./ui/ReplayBranchPeek").then((m) => m.ReplayBranchPeek));
export const ReplayScrubber = laterPart(() => import("./ui/ReplayScrubber").then((m) => m.ReplayScrubber));
export const DeleteConfirm = laterPart(() => import("./ui/DeleteConfirm").then((m) => m.DeleteConfirm));
export const CompareSheet = laterPart(() => import("./ui/CompareOffer").then((m) => m.CompareSheet));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [LookSheet, LookPanel, SideChat, FindInChat, CheckpointPicker, ReplayBranchPeek, ReplayScrubber, DeleteConfirm, MemoryPop, CompareSheet]) await part.ready().catch(() => {});
