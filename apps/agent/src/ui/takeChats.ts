// An export of chats that the person brought into Mini and chose the Agent for (`file.bring`, docs/CONTRACT.md § 5): it opens "Import or
// export chats" with it, as if it had been chosen there. Nothing is read or added here.
import { windowOpen } from "@mini/bring/brought";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import type { Controller } from "./controller";

export const takeChats = (m: Parameters<typeof onBroughtFiles>[0], c: Pick<Controller, "state" | "set">): (() => void) =>
  onBroughtFiles(m, (files) => {
    if (!c.state.ready) return false;
    if (c.state.importChats || windowOpen()) return "Finish or close what is open in Agent first.";
    c.set({ importChats: true, broughtChats: files });
  });
