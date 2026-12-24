import { describe, expect, it } from "vitest";
import { CHAT_MODES, CHAT_MODE_INFO, CHAT_PRESETS, chatModeOf, foldsWork, nextChatMode, runFoldsWork, runModeWords } from "../src/core/chat-mode";
import { INTERACTION_MODES, type Mode } from "../src/core/types";

describe("Chat, Work and Vibe are presets over the two settings a chat has", () => {
  it("reads each preset back from what it sets", () => {
    for (const m of CHAT_MODES) expect(chatModeOf(CHAT_PRESETS[m].interactionMode, CHAT_PRESETS[m].mode)).toBe(m);
  });
  it("calls today's defaults Work, and a chat saved before modes Work too", () => {
    expect(chatModeOf("act", "ask")).toBe("work");
    expect(chatModeOf(undefined, "ask")).toBe("work");
  });
  it("names no preset for Plan or Review, whatever they may do", () => {
    for (const i of INTERACTION_MODES.filter((x) => x !== "act")) for (const m of ["read", "ask", "full"] as Mode[]) expect(chatModeOf(i, m)).toBeUndefined();
  });
  it("lets Chat change nothing and never lets a preset past Make changes in Mini", () => {
    expect(CHAT_PRESETS.chat.mode).toBe("read");
    expect(CHAT_PRESETS.vibe.mode).toBe("full");
    expect(CHAT_MODE_INFO.vibe.sub).toBe("Makes changes in Mini as it goes. Still asks before anything leaves Mini or is deleted");
  });
  it("goes round, and from outside the presets to Work", () => {
    expect([nextChatMode("chat"), nextChatMode("work"), nextChatMode("vibe"), nextChatMode(undefined)]).toEqual(["work", "vibe", "chat", "work"]);
  });
  it("shows the work in Work, and one line of it in Chat and Vibe", () => {
    expect(CHAT_MODES.map(foldsWork)).toEqual([true, false, true]);
    expect(foldsWork(undefined)).toBe(false);
    expect(runFoldsWork({ mode: "read" })).toBe(true);
    expect(runFoldsWork({ mode: "read", interactionMode: "review" })).toBe(false);
  });
  it("names a finished run's mode in the menu's words, never the stored ids", () => {
    expect(runModeWords({ mode: "ask" })).toBe("Work");
    expect(runModeWords({ mode: "read", interactionMode: "act" })).toBe("Chat");
    expect(runModeWords({ mode: "read", interactionMode: "plan" })).toBe("Plan, looks only");
    expect(runModeWords({ mode: "ask", interactionMode: "review" })).toBe("Review, asks first");
  });
});
