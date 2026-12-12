// Labs, Ask from where it asked, round thirteen: the shell's side of the pulse on a background tab. The Browser marks a tab whose
// permission card waits with `state.badge` "asking" and a subtitle that starts with the sentence naming the site; the shell shows
// the mark only for a tab that is not in front, on the header of a pane that is not focused, and speaks each new wait once.
import { describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { ASKING_BADGE, askingAway, askingOf, newAsks, paneAsking, startAskPulse } from "./askPulse";
import type { SbEntry } from "./sidebarModel";

const announced: string[] = [];
vi.mock("./announce", () => ({ announce: (t: string) => { announced.push(t); } }));

const row = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Watch", url: "https://live.news.example/", ownerInstance: "pane-b", state: { active: true, badge: ASKING_BADGE }, subtitle: "news.example is asking to use your camera", ...extra });

describe("what the row says", () => {
  it("reads the sentence from the subtitle's first part, only for a tab with the asking badge", () => {
    expect(askingOf(row())).toBe("news.example is asking to use your camera");
    expect(askingOf(row({ subtitle: "news.example is asking to use your camera · Agent" }))).toBe("news.example is asking to use your camera");
    expect(askingOf(row({ subtitle: undefined }))).toBe("A page is asking for permission");
    expect(askingOf(row({ state: { active: true, badge: "Chromium" } }))).toBeNull();
    expect(askingOf(row({ kind: "chat" }))).toBeNull();
  });

  it("the mark is for a tab that is not in front: never on the selected row, whose card is in view", () => {
    expect(askingAway(row({ selected: true }))).toBeNull();
    expect(askingAway(row())).toBe("news.example is asking to use your camera");
  });
});

describe("the pane header", () => {
  it("shows the wait for the tab a pane shows, only when that pane is not focused", () => {
    const list = [row({ id: "t0", ownerInstance: "pane-b", state: { active: false, badge: ASKING_BADGE } }), row()];
    expect(paneAsking(list, "pane-b", "pane-a")).toBe("news.example is asking to use your camera");
    expect(paneAsking(list, "pane-b", "pane-b")).toBeNull();
    expect(paneAsking(list, "pane-c", "pane-a")).toBeNull();
    // The pane shows another tab: a background tab's wait is on its row, not on the pane.
    expect(paneAsking([row({ state: { active: false, badge: ASKING_BADGE } })], "pane-b", "pane-a")).toBeNull();
  });
});

describe("announced politely once", () => {
  it("speaks a wait once when it first shows away from view, again only for a new wait", () => {
    let r = newAsks([row()], new Set());
    expect(r.speak).toEqual(["news.example is asking to use your camera. Waiting in another tab."]);
    r = newAsks([row()], r.keys);
    expect(r.speak).toEqual([]);
    // Answered: forgotten. A later wait on the same tab is spoken again.
    r = newAsks([], r.keys);
    expect(r.keys.size).toBe(0);
    expect(newAsks([row()], r.keys).speak).toHaveLength(1);
  });

  it("a wait first seen in front is the card itself and is not spoken, also when the person then switches away", () => {
    let r = newAsks([row({ selected: true })], new Set());
    expect(r.speak).toEqual([]);
    r = newAsks([row()], r.keys);
    expect(r.speak).toEqual([]);
  });

  it("the announcer follows the sidebar's rows", async () => {
    const list = signal<SbEntry[]>([]);
    startAskPulse(list);
    list.value = [row()];
    list.value = [row(), row({ id: "t2", title: "Other", state: { active: false }, subtitle: undefined })];
    expect(announced).toEqual(["news.example is asking to use your camera. Waiting in another tab."]);
  });
});
