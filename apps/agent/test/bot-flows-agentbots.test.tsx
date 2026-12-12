// @vitest-environment happy-dom
// AGT-48 and AGT-49: the fleet's simple chips (Needs you / Idle / Scheduled) that filter it, with a "Next run" column
// and each row's detailed state kept; bot mail as Inbox / Answers / Held tabs with counts, and a held mail's "Start it",
// Ignore and Delete, with Undo while the record is as the delete left it. (AGT-47's Memory tab: bot-studio-tabs.test.tsx.)
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botRuntimeOf } from "../src/core/bot-engine";
import { claimBotMail, deleteBotMail, getBotMail, mailRecordLine, mailTabsOf, restoreBotMail, type BotMailRecord } from "../src/core/mail";
import { MemoryKv } from "../src/core/store";
import type { BotTrigger, Conversation } from "../src/core/types";
import * as actions from "../src/ui/bots/actions";
import { FleetHome, fleetGroup, fleetNextRun } from "../src/ui/bots/Fleet";
import type { Controller, UiState } from "../src/ui/controller";
import { MailView } from "../src/ui/MailView";

vi.mock("../src/ui/bots/actions", async (orig) => ({ ...(await orig<typeof import("../src/ui/bots/actions")>()), loadFleet: vi.fn() }));
const mocked = vi.mocked(actions);

const daily: BotTrigger = { id: "t1", kind: "schedule", label: "Daily", enabled: true, scheduleHint: "Every day at 09:00" };
const off: BotTrigger = { ...daily, id: "t2", enabled: false };
const hook: BotTrigger = { id: "t3", kind: "webhook", label: "Hook", enabled: true };
const runtime = (id: string, extra: Partial<Conversation> = {}, dead = 0) => botRuntimeOf({ id, title: id, updatedAt: 1, botRole: "Helper", ...extra } as Conversation, dead);
const fleetBot = (id: string, triggers: BotTrigger[], extra: Partial<Conversation> = {}, dead = 0) => ({ ...runtime(id, { botTriggers: triggers, ...extra }, dead), triggers });

describe("fleetGroup", () => {
  it("puts a bot that waits on the person, or is in trouble, under Needs you, whatever its schedule", () => {
    expect(fleetGroup(runtime("a", { botHealth: { circuitOpen: true, consecutiveFailures: 3 } as Conversation["botHealth"] }), 5)).toBe("needs-you");
    expect(fleetGroup(runtime("a", {}, 2), 5)).toBe("needs-you");
    expect(fleetGroup(runtime("a", { lastStatus: "waiting" }), 5)).toBe("needs-you");
    expect(fleetGroup(runtime("a", { lastStatus: "error" }), 5)).toBe("needs-you");
    expect(fleetGroup(runtime("a"), 5, true)).toBe("needs-you");
  });

  it("calls a bot with a next run Scheduled, and one with none Idle", () => {
    expect(fleetGroup(runtime("a", { botTriggers: [daily] }), 5)).toBe("scheduled");
    expect(fleetGroup(runtime("a"), undefined)).toBe("idle");
    expect(fleetGroup(runtime("a", { botTriggers: [hook] }), undefined)).toBe("idle");
    expect(fleetGroup(runtime("a", { botTriggers: [off] }), undefined)).toBe("idle");
  });

  it("says a dash in the Next run column when nothing is scheduled", () => {
    const now = new Date(2026, 0, 5, 8, 0).getTime();
    expect(fleetNextRun(undefined, now)).toBe("—");
    expect(fleetNextRun(now + 30 * 60_000, now)).toBe("in 30 min");
    expect(fleetNextRun(new Date(2026, 0, 6, 9, 0).getTime(), now)).toBe("tomorrow 09:00");
  });
});

const C = {} as unknown as Controller;
const S = { convs: [], sessions: {}, runs: {}, deadLetters: [], tasks: { runs: [] } } as unknown as UiState;
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const mount = (node: preact.VNode) => { const root = document.createElement("div"); document.body.appendChild(root); act(() => render(node, root)); return root; };
const click = (el: Element | undefined | null) => act(async () => { (el as HTMLElement).click(); await new Promise((r) => setTimeout(r, 10)); });
const chip = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Show bots"] button')].find((b) => b.textContent?.startsWith(name));
const rowIds = () => [...document.querySelectorAll(".bsx-fleet-row")].map((r) => r.getAttribute("data-bot"));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { document.body.innerHTML = ""; });

describe("the fleet page", () => {
  const fleet = () => [fleetBot("broken", [daily], { botHealth: { circuitOpen: true, consecutiveFailures: 3 } as Conversation["botHealth"] }), fleetBot("daily", [daily]), fleetBot("ondemand", []), fleetBot("paused", [off])];

  it("has Needs you / Idle / Scheduled chips with counts, and a Next run for each bot", async () => {
    mocked.loadFleet.mockResolvedValueOnce(fleet());
    mount(<FleetHome c={C} s={S} onSelect={() => {}} onStart={() => {}} />);
    await tick();
    expect([...document.querySelectorAll('[aria-label="Show bots"] button')].map((b) => b.textContent)).toEqual(["Needs you1", "Idle2", "Scheduled1"]);
    const next = (id: string) => document.querySelector(`[data-bot="${id}"] .bsx-fleet-next`);
    expect(next("daily")?.textContent).toMatch(/^Next run: (any moment|in \d+ min|today|tomorrow|\w{3}) ?/);
    expect(next("daily")?.getAttribute("data-next")).not.toBe("");
    expect(next("ondemand")?.textContent).toBe("Next run: —");
  });

  it("filters by a chip, keeps each row's detailed state, and shows every bot again on a second press", async () => {
    mocked.loadFleet.mockResolvedValueOnce(fleet());
    mount(<FleetHome c={C} s={S} onSelect={() => {}} onStart={() => {}} />);
    await tick();
    await click(chip("Idle"));
    expect(chip("Idle")?.getAttribute("aria-pressed")).toBe("true");
    expect(rowIds()).toEqual(["ondemand", "paused"]);
    expect([...document.querySelectorAll(".bsx-fleet-row .mini-chip")].map((x) => x.textContent)).toEqual(["On demand", "Paused: its triggers are off"]);
    await click(chip("Needs you"));
    expect(rowIds()).toEqual(["broken"]);
    expect(document.querySelector('[data-bot="broken"]')?.textContent).toContain("Stopped after repeated failures");
    await click(chip("Needs you"));
    expect(rowIds()).toEqual(["broken", "daily", "ondemand", "paused"]);
  });

  it("says when a chip has no bots, with a way back to all of them", async () => {
    mocked.loadFleet.mockResolvedValueOnce([fleetBot("ondemand", [])]);
    mount(<FleetHome c={C} s={S} onSelect={() => {}} onStart={() => {}} />);
    await tick();
    await click(chip("Scheduled"));
    expect(document.body.textContent).toContain("No bots are scheduled.");
    await click([...document.querySelectorAll("button")].find((b) => b.textContent === "Show every bot"));
    expect(rowIds()).toEqual(["ondemand"]);
  });
});

// ---------------------------------------------------------------- bot mail

const rec = (id: string, extra: Partial<BotMailRecord> = {}): BotMailRecord => ({ id, conversation: `c_${id}`, seq: 1, from: "user:alice", subject: id, hops: 0, at: Date.now(), state: "done", handledAt: 1, ...extra } as BotMailRecord);

describe("which tab a mail is under", () => {
  it("is the Inbox for every mail, Answers when answered, Held while it waits, and nowhere once deleted", () => {
    expect(mailTabsOf(rec("a"))).toEqual(["inbox"]);
    expect(mailTabsOf(rec("a", { replies: ["r1"] }))).toEqual(["inbox", "answers"]);
    expect(mailTabsOf(rec("a", { state: "waiting" }))).toEqual(["inbox", "held"]);
    expect(mailTabsOf(rec("a", { state: "skipped", reason: "deleted" }))).toEqual([]);
    expect(mailTabsOf(rec("a", { notice: { code: "undelivered" } as unknown as BotMailRecord["notice"] }))).toEqual(["inbox"]);
  });
});

describe("deleting held mail", () => {
  it("takes only a waiting mail, keeps it as a marker so it is never taken again, and Undo puts it back waiting", async () => {
    const kv = new MemoryKv();
    await claimBotMail(kv, "b", { id: "m1", conversation: "c1", seq: 1, from: "user:alice", hops: 0, at: 1, members: ["user:alice"] as never }, 1, { hold: true });
    expect(await deleteBotMail(kv, "b", "m1", 2)).toBeTruthy();
    const gone = await getBotMail(kv, "b", "m1");
    expect(gone).toMatchObject({ state: "skipped", reason: "deleted", members: ["user:alice"] });
    expect(gone && mailRecordLine(gone)).toBe("Deleted");
    // the same message again is not taken: the marker is still there
    expect((await claimBotMail(kv, "b", { id: "m1", conversation: "c1", seq: 1, from: "user:alice", hops: 0, at: 1 }, 3, { hold: true })).claimed).toBe(false);
    expect(await deleteBotMail(kv, "b", "m1", 3)).toBeUndefined();
    expect(await restoreBotMail(kv, "b", "m1")).toBeTruthy();
    expect(await getBotMail(kv, "b", "m1")).toMatchObject({ state: "waiting", members: ["user:alice"] });
    expect((await getBotMail(kv, "b", "m1"))?.reason).toBeUndefined();
    // Undo takes back only a delete
    expect(await restoreBotMail(kv, "b", "m1")).toBeUndefined();
  });
});

function mailController(records: BotMailRecord[]) {
  const s = { convs: [{ id: "b", bot: true, title: "Scout" }], sessions: {}, botPictures: {}, mail: { loading: false, bots: [{ id: "b", title: "Scout", address: "bot:u1/b", unread: 0, records }] } } as unknown as UiState;
  const c = {
    loadMail: vi.fn(async () => undefined),
    checkMail: vi.fn(async () => undefined),
    approveMail: vi.fn(async () => "ran"),
    declineMail: vi.fn(async () => true),
    deleteMail: vi.fn(async () => true),
    restoreMail: vi.fn(async () => true),
  };
  return { c: c as unknown as Controller & typeof c, s };
}
const tabs = () => [...document.querySelectorAll('[role="tab"]')];
const tab = (name: string) => tabs().find((t) => t.textContent?.startsWith(name));
const subjects = () => [...document.querySelectorAll(".ag-mail-list .ag-mail-subject")].map((x) => x.textContent);

describe("the Mail page", () => {
  const records = () => [rec("held", { state: "waiting" }), rec("answered", { replies: ["r1"] }), rec("read")];

  it("has Inbox, Answers and Held tabs with their counts, and opens on the Inbox", async () => {
    const { c, s } = mailController(records());
    mount(<MailView c={c} s={s} />);
    await tick();
    expect(tabs().map((t) => t.textContent)).toEqual(["Inbox3, 3", "Answers1, 1", "Held1, 1"]);
    expect(tab("Inbox")?.getAttribute("aria-selected")).toBe("true");
    expect(subjects()).toEqual(["held", "answered", "read"]);
    await click(tab("Answers"));
    expect(subjects()).toEqual(["answered"]);
    await click(tab("Held"));
    expect(subjects()).toEqual(["held"]);
    expect(document.querySelector('[role="tabpanel"]')?.getAttribute("aria-label")).toBe("Held");
  });

  it("gives a held mail Start it, Ignore and Delete", async () => {
    const { c, s } = mailController(records());
    mount(<MailView c={c} s={s} />);
    await tick();
    await click(tab("Held"));
    const names = [...document.querySelectorAll(".ag-mail-acts button")].map((b) => b.textContent);
    expect(names).toEqual(["Start it", "Ignore", "Delete"]);
    await click([...document.querySelectorAll(".ag-mail-acts button")].find((b) => b.textContent === "Start it"));
    expect(c.approveMail).toHaveBeenCalledWith("b", "held");
  });

  it("deletes a held mail and offers Undo, which puts it back", async () => {
    const { c, s } = mailController(records());
    mount(<MailView c={c} s={s} />);
    await tick();
    await click(tab("Held"));
    await click(document.querySelector('.ag-mail-acts button[aria-label="Delete “held”"]'));
    expect(c.deleteMail).toHaveBeenCalledWith("b", "held");
    expect(document.querySelector(".ag-mail-undo")?.textContent).toContain("Deleted “held”.");
    await click(document.querySelector('button[aria-label="Undo deleting “held”"]'));
    expect(c.restoreMail).toHaveBeenCalledWith("b", "held");
    expect(document.querySelector(".ag-mail-undo")).toBeNull();
  });

  it("says so when a mail cannot be brought back", async () => {
    const { c, s } = mailController(records());
    c.restoreMail.mockResolvedValueOnce(false);
    mount(<MailView c={c} s={s} />);
    await tick();
    await click(document.querySelector('.ag-mail-acts button[aria-label="Delete “held”"]'));
    await click(document.querySelector('button[aria-label="Undo deleting “held”"]'));
    expect(document.querySelector(".ag-mail-undo")?.textContent).toContain("can't be brought back now");
  });

  it("leaves a deleted mail off every tab", async () => {
    const { c, s } = mailController([rec("gone", { state: "skipped", reason: "deleted" }), rec("read")]);
    mount(<MailView c={c} s={s} />);
    await tick();
    expect(tabs().map((t) => t.textContent)).toEqual(["Inbox1, 1", "Answers0, 0", "Held0, 0"]);
    expect(subjects()).toEqual(["read"]);
    await click(tab("Held"));
    expect(document.body.textContent).toContain("Nothing held for you.");
  });
});
