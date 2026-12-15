// @vitest-environment happy-dom
// A bot's version history where a person meets it: every save of who the bot is or how it behaves keeps a version,
// the Profile tab lists the last ones with what changed in plain words, and Restore puts one back as a new version
// (so a restore can itself be undone). Schedules, triggers, handoffs and the picture are not versioned.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { BotVersion } from "../src/core/bot-history";
import { K, convKeys } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { BotHistory } from "../src/ui/bots/History";
import type { Controller } from "../src/ui/controller";
import { studioHarness } from "./studioHarness";

const need = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const h = studioHarness();

const profile = () => h.panel("overview");
const history = () => {
  const el = h.section("overview", "History");
  if (!el) throw new Error("No History section");
  return el;
};
const rows = () => [...history().querySelectorAll<HTMLElement>(".bs-history > li")];
/** What each row says changed, newest first. */
const lines = () => rows().map((r) => r.querySelector(".bs-history-what")?.textContent?.trim() ?? "");
const restoreIn = (row: HTMLElement | undefined) => (row ? h.button("Restore", row) : undefined);
const kept = (data: Map<string, unknown>, id: string) => (data.get(K.botHistory(id)) ?? []) as BotVersion[];
const named = <T extends HTMLElement = HTMLInputElement>(label: string) => h.field<T>(label, profile());
const saveProfile = async () => { await h.click(h.button("Save profile", profile())); };

describe("what keeps a version", () => {
  it("saving the profile: history starts with the bot as it was, then the save", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    const list = kept(data, scout);
    expect(list).toHaveLength(2);
    expect(list[0]?.settings.botIdentity?.tagline).toBe("Finds things out");
    expect(list[1]?.settings.botIdentity?.tagline).toBeUndefined();
    expect(list[1]?.title).toBe("Scout");
  });

  it("saving how it behaves", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    expect(kept(data, scout).map((v) => v.settings.botRole)).toEqual(["Editor", "Researcher"]);
  });

  it("not a save that changed nothing", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Researcher", "Be brief"); });
    expect(kept(data, scout)).toHaveLength(1);
  });

  it("not its triggers: they are not part of a version", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.saveBotTriggers(scout, [{ id: "t1", kind: "event", label: "Deploys", enabled: true, eventTopic: "deploy.finished" }]); });
    expect(kept(data, scout)).toHaveLength(0);
  });

  it("the save stands when history cannot be read or written, and nothing is said to have failed", async () => {
    let broken = "";
    const { c, data, scout } = await h.setup({ kvGet: (key, stored) => { if (key === broken) throw new Error("storage is away"); return stored; } });
    broken = K.botHistory(scout);
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBe("Finds things out");
    expect([...profile().querySelectorAll(".bs-savebar [role='alert']")]).toHaveLength(0);
  });

  it("is deleted with the bot", () => {
    expect(convKeys("b1")).toContain(K.botHistory("b1"));
  });
});

describe("the Profile tab's history", () => {
  it("sits between the preview and the export, and says there is none yet for a bot never saved", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    expect(h.sections("overview")).toEqual(["Identity", "First words", "Preview", "History", "Export this bot"]);
    expect(rows()).toHaveLength(0);
    expect(history().textContent).toContain("No earlier versions yet");
  });

  it("lists the saves newest first, each with what changed, and marks the one the bot is on", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    await h.type(named("Name"), "Hawk");
    await h.type(named<HTMLTextAreaElement>("About"), "Reads the release notes.");
    await saveProfile();
    expect(lines()).toEqual(["Changed the name and about text", "Changed the tagline", "The earliest version kept"]);
    expect(rows()[0]?.textContent).toContain("Current");
    expect(restoreIn(rows()[0])).toBeUndefined();
    expect(restoreIn(rows()[1])).toBeTruthy();
    expect(restoreIn(rows()[2])).toBeTruthy();
  });

  it("ties each Restore to the version it puts back", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    const b = restoreIn(rows()[1]);
    const described = b?.getAttribute("aria-describedby");
    expect(described).toBeTruthy();
    expect(document.getElementById(described ?? "")?.textContent).toContain("The earliest version kept");
  });

  it("marks none as current when the bot was changed some other way since", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    await h.patchBot(c, data, scout, { botRole: "Imported" });
    await h.settle();
    expect(history().textContent).not.toContain("Current");
    expect(rows().every((r) => !!restoreIn(r))).toBe(true);
  });

  it("checks unavailable Bot History once per Retry and keeps the recorded versions intact", async () => {
    let broken = "";
    const { c, data, scout } = await h.setup({ kvGet: (key, stored) => { if (key === broken) throw new Error("unavailable"); return stored; } });
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    broken = K.botHistory(scout);
    await h.open(c, scout);
    const retry = need(h.button("Retry", history()), "Retry button");
    const load = c.loadBotHistory.bind(c);
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const read = vi.spyOn(c, "loadBotHistory").mockImplementation(async id => { await held; await load(id); });
    broken = "";
    retry.focus();
    try {
      await act(() => { retry.click(); retry.click(); });
      expect(read.mock.calls).toEqual([[scout]]);
      expect(history().querySelector("[role='status']")?.textContent).toBe("Checking saved history…");
      expect(history().querySelector("[role='alert']")).toBeNull();
      expect(retry.getAttribute("aria-busy")).toBe("true");
      expect(document.activeElement).toBe(retry);
    } finally { await act(async () => { release(); await held; }); }
    await vi.waitFor(() => expect(lines()).toEqual(["Changed the role", "The earliest version kept"]));
    expect(kept(data, scout)).toHaveLength(2);
  });

  it("says it could not load, with a Retry, when the read fails; never that there is none", async () => {
    let broken = "";
    const { c, data, scout } = await h.setup({ kvGet: (key, stored) => { if (key === broken) throw new Error("storage is away"); return stored; } });
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    broken = K.botHistory(scout);
    await h.open(c, scout);
    expect(history().querySelector("[role='alert']")?.textContent).toContain("Could not load its history");
    expect(history().textContent).not.toContain("No earlier versions yet");
    broken = "";
    await h.click(h.button("Retry", history()));
    expect(lines()).toEqual(["Changed the role", "The earliest version kept"]);
    expect(kept(data, scout)).toHaveLength(2);
  });
});

describe("restoring a version", () => {
  it("puts the bot back, shows it in the fields, and is itself a new version that names the one restored", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Name"), "Hawk");
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    await h.click(restoreIn(rows()[1]));
    expect(h.stored(data, scout)?.title).toBe("Scout");
    expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBeUndefined();
    expect(named("Name").value).toBe("Scout");
    expect(named("Tagline").value).toBe("");
    expect(rows()).toHaveLength(3);
    expect(lines()[0]).toMatch(/^Restored the version from /);
    expect(rows()[0]?.textContent).toContain("Current");
    expect([...history().querySelectorAll("[role='status']")].map((x) => x.textContent?.trim())).toContain("Restored as a new version, so it can be undone.");
  });

  it("can be undone by restoring the version before it", async () => {
    const { c, data, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    await h.click(restoreIn(rows()[1]));
    await h.click(restoreIn(rows()[1]));
    expect((h.stored(data, scout)?.botIdentity as { tagline?: string } | undefined)?.tagline).toBe("Finds things out");
    expect(rows()).toHaveLength(4);
  });

  it("clears a setting the bot did not have then", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Researcher", "Be brief", { persona: "friendly", maxSteps: 7 }); });
    expect(h.stored(data, scout)?.botPersona).toBe("friendly");
    await h.open(c, scout);
    await h.click(restoreIn(rows()[1]));
    expect(h.stored(data, scout)?.botPersona).toBeUndefined();
    expect(h.stored(data, scout)?.botMaxSteps).toBeUndefined();
  });

  it("leaves its triggers as they are now", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await act(async () => { await c.saveBotTriggers(scout, [{ id: "t1", kind: "event", label: "Deploys", enabled: true, eventTopic: "deploy.finished" }]); });
    await h.open(c, scout);
    await h.click(restoreIn(rows()[1]));
    expect(h.stored(data, scout)?.botRole).toBe("Researcher");
    expect((h.stored(data, scout)?.botTriggers as unknown[] | undefined) ?? []).toHaveLength(1);
  });

  it("waits for a run to finish, and says so beside the buttons", async () => {
    const { c, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...c.state.sessions[scout], running: true } as never } }); });
    const b = restoreIn(rows()[1]);
    expect(b?.disabled).toBe(true);
    expect(history().textContent).toContain("Wait for the current run to finish");
  });

  it("says why, and changes nothing, when the version is no longer kept", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    data.set(K.botHistory(scout), kept(data, scout).slice(0, 1));
    await h.click(restoreIn(rows()[1]));
    expect(history().querySelector("[role='alert']")?.textContent).toContain("no longer kept");
    expect(h.stored(data, scout)?.botRole).toBe("Editor");
  });
});

it.each([true, false])("keeps focus on the reviewed History row only when Restore owned it (%s)", async ownsFocus => {
  const { c, data, scout } = await h.setup();
  await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
  await h.open(c, scout);
  const row = rows()[1];
  const open = h.button("Open", row)!;
  await h.click(open);
  const restore = h.button("Restore this version", row)!;
  const outside = document.body.appendChild(document.createElement("button"));
  const write = c.restoreBotVersion.bind(c);
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const attempted = vi.spyOn(c, "restoreBotVersion").mockImplementation(async (...args) => { await held; await write(...args); });
  try {
    await act(() => { (ownsFocus ? restore : outside).focus(); restore.click(); restore.click(); });
    expect(attempted).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(ownsFocus ? open : outside);
    if (ownsFocus) outside.focus();
    await act(async () => { finish(); await held; });
    await vi.waitFor(() => expect(kept(data, scout)).toHaveLength(3));
    expect(document.activeElement).toBe(outside);
    expect(h.stored(data, scout)?.botRole).toBe("Researcher");
  } finally { finish(); outside.remove(); }
});

it("restores a bot version once when the same control receives rapid clicks", async () => {
  const { c, data, scout } = await h.setup();
  await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
  await h.open(c, scout);
  const restore = c.restoreBotVersion.bind(c);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const spy = vi.spyOn(c, "restoreBotVersion").mockImplementation(async (...args) => {
    await pending;
    await restore(...args);
  });
  const button = need(restoreIn(rows()[1]), "Restore button");
  try {
    await act(() => { button.click(); button.click(); });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    await act(async () => { release(); await pending; });
    await vi.waitFor(() => expect(kept(data, scout)).toHaveLength(3));
    expect(h.stored(data, scout)?.botRole).toBe("Researcher");
  } finally { release(); spy.mockRestore(); }
});

describe("each version has a number", () => {
  /** What each row starts with: its `v` number, ahead of the date. */
  const numbers = () => rows().map((r) => r.querySelector(".bd-text")?.textContent?.trim().split(/\s/)[0] ?? "");

  it("saving twice numbers the two rows v2 and v1", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    expect(numbers()).toEqual(["v2", "v1"]);
  });

  it("a bot kept before numbers existed reads v3, v2, v1", async () => {
    const { c, data, scout } = await h.setup();
    const v = (at: number, botRole: string): BotVersion => ({ at, title: "Scout", settings: { botRole } });
    data.set(K.botHistory(scout), [v(30, "C"), v(20, "B"), v(10, "A")]);
    await h.open(c, scout);
    expect(numbers()).toEqual(["v3", "v2", "v1"]);
  });

  it("a restore is the next number", async () => {
    const { c, scout } = await h.setup();
    await h.open(c, scout);
    await h.type(named("Tagline"), "Finds things out");
    await saveProfile();
    await h.click(restoreIn(rows()[1]));
    expect(numbers()).toEqual(["v3", "v2", "v1"]);
  });
});

it.each([
  { focus: "the inline Close", focused: true },
  { focus: "a different control", focused: false },
])("keeps the right focus when closing a version with focus on $focus", async ({ focused }) => {
  const root = document.body.appendChild(document.createElement("div"));
  const outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Other control";
  const conv: Conversation = { id: "fixture-bot", title: "Project Notes", createdAt: 1, updatedAt: 2, history: [], items: [], bot: true };
  const versions: BotVersion[] = [
    { at: 2, title: conv.title, settings: { botRole: "Current role" } },
    { at: 1, title: conv.title, settings: { botRole: "Earlier role" } },
  ];
  const loadBotHistory = vi.fn(async () => {});
  const restoreBotVersion = vi.fn();
  const c = { loadBotHistory, restoreBotVersion } as unknown as Controller;
  try {
    await act(() => render(<BotHistory c={c} conv={conv} versions={versions} running={false} />, root));
    const [first, second] = root.querySelectorAll(".bs-history-item");
    const firstToggle = first?.querySelector<HTMLButtonElement>("button[aria-expanded]");
    const toggle = second?.querySelector<HTMLButtonElement>("button[aria-expanded]");
    if (!firstToggle || !toggle) throw new Error("Missing a version disclosure");
    await act(() => toggle.click());
    expect(second?.querySelector(".bs-version-open")?.textContent).toContain("Earlier role");
    expect(second?.querySelector(".bs-version-open")?.textContent).not.toBe(first?.querySelector(".bs-version-open")?.textContent);
    expect(firstToggle.getAttribute("aria-expanded")).toBe("false");
    const close = [...(second?.querySelectorAll<HTMLButtonElement>(".bs-version-open button") ?? [])].find((b) => b.textContent === "Close");
    if (!close) throw new Error("Missing inline Close");
    const prior = focused ? close : outside;
    prior.focus();
    expect(document.activeElement).toBe(prior);
    await act(() => close.click());
    expect(close.isConnected).toBe(false);
    expect(toggle.textContent).toBe("Open");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(focused ? toggle : outside);
    expect(firstToggle.getAttribute("aria-expanded")).toBe("false");
    expect(loadBotHistory).toHaveBeenCalledExactlyOnceWith("fixture-bot");
    expect(restoreBotVersion).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    outside.remove();
  }
});

describe("opening a version (AGT-43)", () => {
  const openIn = (row: HTMLElement | undefined) => (row ? h.button("Open", row) : undefined);
  const region = () => history().querySelector<HTMLElement>(".bs-version-open");
  const cards = (kind: "removed" | "added") => [...(region()?.querySelectorAll(`.bs-version-card.${kind}`) ?? [])].map((x) => x.textContent ?? "");

  it("shows what a save removed and added, in plain words, and everything the version holds, read-only", async () => {
    const { c, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Researcher", "Never send mail without asking."); });
    await act(async () => { await c.configureBot(scout, "Researcher", "Ask before sending."); });
    await h.open(c, scout);
    const open = openIn(rows()[0]);
    expect(open?.getAttribute("aria-expanded")).toBe("false");
    await h.click(open);
    expect(open?.getAttribute("aria-expanded")).toBe("true");
    expect(region()?.getAttribute("aria-label")).toMatch(/^The version from /);
    expect(cards("removed")).toEqual(["RemovedNever send mail without asking."]);
    expect(cards("added")).toEqual(["AddedAsk before sending."]);
    const facts = region()?.querySelector(".bs-version-facts")?.textContent ?? "";
    expect(facts).toContain("Instructions");
    expect(facts).toContain("Researcher");
    expect(region()?.querySelector("input, textarea, select")).toBeNull();
    expect(region()?.textContent).toContain("This is the bot as it is now.");
    await h.click(h.button("Close", region() ?? undefined));
    expect(region()).toBeNull();
  });

  it.each(["another version", "the same version"])("keeps a newer preview of %s open after a delayed restore", async (inspect) => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Short sentences."); });
    await act(async () => { await c.configureBot(scout, "Editor", "Short headings."); });
    await h.open(c, scout);
    const original = kept(data, scout)[2]!;
    const restore = c.restoreBotVersion.bind(c);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const spy = vi.spyOn(c, "restoreBotVersion").mockImplementation(async (...args) => {
      await pending;
      await restore(...args);
    });
    try {
      await h.click(openIn(rows()[2]));
      await h.click(h.button("Restore this version", region() ?? undefined));
      expect(spy).toHaveBeenCalledExactlyOnceWith(scout, original.at);

      await h.click(h.button("Close", region() ?? undefined));
      expect(region()).toBeNull();
      await h.click(openIn(rows()[inspect === "another version" ? 1 : 2]));
      const preview = region();
      expect(preview).not.toBeNull();
      const reviewedFacts = preview?.querySelector(".bs-version-facts")?.textContent;
      expect(reviewedFacts).toContain(inspect === "another version" ? "Short sentences." : "Researcher");

      await act(async () => { release(); await pending; });
      await vi.waitFor(() => expect(history().textContent).toContain("Restored as a new version"));
      expect(kept(data, scout)[0]?.restoredFrom).toBe(original.at);
      expect(region()?.querySelector(".bs-version-facts")?.textContent).toBe(reviewedFacts);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { release(); spy.mockRestore(); }
  });

  it.each(["close", "replace", "close and reopen"] as const)("retires the expanded Restore when the user chooses to %s", async transition => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    const version = kept(data, scout)[1]!;
    const restore = vi.spyOn(c, "restoreBotVersion").mockResolvedValue(undefined);
    try {
      const row = rows()[1];
      const toggle = openIn(row)!;
      const other = openIn(rows()[0])!;
      await h.click(toggle);
      const oldRestore = h.button("Restore this version", region() ?? undefined)!;
      const close = h.button("Close", region() ?? undefined)!;
      await act(() => {
        if (transition === "replace") other.click();
        else close.click();
        if (transition === "close and reopen") toggle.click();
        oldRestore.click();
      });
      expect(restore).not.toHaveBeenCalled();
      if (!region()?.querySelector(".bs-version-acts") || !h.button("Restore this version", region() ?? undefined)) {
        await h.click(openIn(row));
      }
      await h.click(h.button("Restore this version", region() ?? undefined));
      expect(restore).toHaveBeenCalledExactlyOnceWith(scout, version.at);
    } finally { restore.mockRestore(); }
  });

  it("restores the opened version from inside it", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    await h.click(openIn(rows()[1]));
    expect(region()?.textContent).toContain("The earliest version kept");
    await h.click(h.button("Restore this version", region() ?? undefined));
    expect(h.stored(data, scout)?.botRole).toBe("Researcher");
    expect(region()).toBeNull();
  });
});

describe("undoing a restore (AGT-43)", () => {
  it("the restored row has an Undo that puts back the version before it, as a new version", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    expect(h.button("Undo", rows()[0])).toBeUndefined();
    await h.click(restoreIn(rows()[1]));
    expect(h.stored(data, scout)?.botRole).toBe("Researcher");
    expect(rows()[0]?.textContent).toContain("Current");
    const undo = h.button("Undo", rows()[0]);
    expect(undo).toBeTruthy();
    await h.click(undo);
    expect(h.stored(data, scout)?.botRole).toBe("Editor");
    expect(kept(data, scout)).toHaveLength(4);
    expect(lines()[0]).toMatch(/^Restored the version from /);
    expect([...history().querySelectorAll("[role='status']")].map((x) => x.textContent?.trim())).toContain("Undone: the bot is back as it was, as a new version.");
  });

  it("is not offered once the bot changed some other way since the restore", async () => {
    const { c, data, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    await h.click(restoreIn(rows()[1]));
    await h.patchBot(c, data, scout, { botRole: "Imported" });
    await h.settle();
    expect(h.button("Undo", history())).toBeUndefined();
  });

  it("waits for a run to finish", async () => {
    const { c, scout } = await h.setup();
    await act(async () => { await c.configureBot(scout, "Editor", "Be brief"); });
    await h.open(c, scout);
    await h.click(restoreIn(rows()[1]));
    await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...c.state.sessions[scout], running: true } as never } }); });
    expect(h.button("Undo", rows()[0])?.disabled).toBe(true);
  });
});
