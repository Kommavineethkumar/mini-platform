// Labs, Ask from where it asked, round thirteen: the pulse on a background tab. Which tabs have a permission card waiting for the
// person, the sentence that names the site, and how it rides on the tab's sidebar entry (state.badge and subtitle, CONTRACT § 3.4).
import { describe, expect, it } from "vitest";
import { ASKING_BADGE, askingByTab, askingLine, personAsk, stripAsking } from "./askPulse";
import { tabToEntry } from "./sidebar";
import type { Prompt } from "./prompts";
import type { Tab, TabsState } from "./types";

const perm = (extra: Record<string, unknown> = {}): Prompt => ({ kind: "permission", requestId: "r1", wvId: "w1", tabId: "t1", at: 1, origin: "https://live.news.example", permission: "camera", ...extra } as Prompt);
const tab = (extra: Partial<Tab> = {}): Tab => ({ id: "t1", url: "https://live.news.example/watch", title: "Watch", private: false, agent: false, lastActive: 1, ...extra } as Tab);
const state = (t: Tab): TabsState => ({ tabs: [t], groups: [], activeId: t.id } as unknown as TabsState);

describe("which card waits for the person", () => {
  it("is the first permission request on the tab that is the person's to answer", () => {
    const q: Prompt[] = [
      { kind: "dialog", requestId: "d1", wvId: "w1", tabId: "t1", at: 1, dialog: "alert", message: "hi", defaultText: "" } as Prompt,
      perm({ requestId: "a1", agent: true }),
      perm({ requestId: "p2", permission: "geolocation" }),
    ];
    expect(personAsk(q, "t1")?.requestId).toBe("p2");
    expect(personAsk(q, "t2")).toBeNull();
  });

  it("a request on a tab the agent drives counts only once the run handed it to the person", () => {
    expect(personAsk([perm({ agent: true })], "t1")).toBeNull();
    expect(personAsk([perm({ agent: true, waiting: { run: "r", label: "Sam's task", since: 1 } })], "t1")?.requestId).toBe("r1");
  });
});

describe("the sentence", () => {
  it("names the asking site by its registrable domain and says what it asks, in the card's words", () => {
    expect(askingLine(perm() as never, false)).toBe("news.example is asking to use your camera");
    expect(askingLine(perm({ permission: "camera", includes: ["camera", "microphone"] }) as never, false)).toBe("news.example is asking to use your camera and microphone");
    expect(askingLine(perm({ permission: "notifications" }) as never, false)).toBe("news.example is asking to show notifications");
  });

  it("a private tab's site never leaves the Browser", () => {
    expect(askingLine(perm() as never, true)).toBe("Asking to use your camera");
    expect(askingByTab([perm()], [{ id: "t1", private: true }])).toEqual({ t1: "Asking to use your camera" });
  });

  it("only tabs with a waiting card are listed", () => {
    expect(askingByTab([perm()], [{ id: "t1" }, { id: "t2" }])).toEqual({ t1: "news.example is asking to use your camera" });
    expect(askingByTab([], [{ id: "t1" }])).toEqual({});
  });
});

describe("the tab's sidebar entry", () => {
  it("carries the asking badge and starts its subtitle with the sentence", () => {
    const t = tab();
    const e = tabToEntry(t, state(t), 0, { now: 2, asking: { t1: "news.example is asking to use your camera" } });
    expect(e.state?.badge).toBe(ASKING_BADGE);
    expect(e.subtitle).toBe("news.example is asking to use your camera");
    const a = tab({ agent: true });
    expect(tabToEntry(a, state(a), 0, { now: 2, asking: { t1: "news.example is asking to use your camera" } }).subtitle).toBe("news.example is asking to use your camera · Agent");
  });

  it("a page held in another view goes by that view's owner entry, not this view's guess", () => {
    const t = tab();
    const held = tabToEntry(t, state(t), 0, { now: 2, owners: { t1: { instance: "v2", asking: "news.example is asking to know your location" } }, asking: {} });
    expect(held.subtitle).toBe("news.example is asking to know your location");
    expect(held.state?.badge).toBe(ASKING_BADGE);
    const answered = tabToEntry(t, state(t), 0, { now: 2, owners: { t1: { instance: "v2" } }, asking: { t1: "stale" } });
    expect(answered.state?.badge).toBeUndefined();
    expect(answered.subtitle).toBeUndefined();
  });

  it("with nothing waiting the entry is unchanged", () => {
    const t = tab();
    expect(tabToEntry(t, state(t), 0, { now: 2 })).toEqual(tabToEntry(t, state(t), 0, { now: 2, asking: {} }));
  });
});

describe("the Browser's own tab strip (round forty-six)", () => {
  const lines = { t1: "news.example is asking to use your camera" };
  it("gives a chip the sentence only when its tab is not in front", () => {
    expect(stripAsking(lines, "t1", false)).toBe("news.example is asking to use your camera");
    expect(stripAsking(lines, "t1", true)).toBeNull();
    expect(stripAsking(lines, "t2", false)).toBeNull();
  });
  it("never reads a name off the object's prototype", () => {
    expect(stripAsking(lines, "toString", false)).toBeNull();
    expect(stripAsking({}, "__proto__", false)).toBeNull();
  });
});
