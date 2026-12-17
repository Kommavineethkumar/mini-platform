// @vitest-environment happy-dom
// PTL-16: each team bot says who owns it and who may use it, and that the person reading it can.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botAccessLine } from "./bots";
import { BotCard, BotSheet, TeamBots } from "./sections/TeamBots";
import type { TeamBot } from "./types";

import { ConfirmHost } from "./kitx";
import { forgetFolds } from "./fold";
import { setAccount } from "./portal";
import { SessionProvider, type Session } from "./session";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request } } }));

const bot = (o: Partial<TeamBot> = {}) => ({ id: "bot_1", orgId: "o", workspaceId: null, name: "Standup bot", role: "Runs the standup", instructions: "", defaultMode: "read",
  recommendedModel: null, scheduleHint: null, allowedActions: [], createdBy: "u", createdByUser: { id: "u", name: "Aiko Tanaka" }, createdAt: 1, updatedAt: 1, tagline: "", ...o }) as unknown as TeamBot;

describe("botAccessLine", () => {
  it("names the owner and the workspace that can use it", () => {
    expect(botAccessLine(bot(), "Platform", "Halcyon Works")).toBe("Owner Aiko Tanaka · Platform can use");
  });
  it("names the whole organisation for an org-wide bot", () => {
    expect(botAccessLine(bot(), null, "Halcyon Works")).toBe("Owner Aiko Tanaka · Everyone in Halcyon Works can use");
  });
  it("leaves the owner out when the portal does not say who it is", () => {
    expect(botAccessLine(bot({ createdByUser: null }), null, "Halcyon Works")).toBe("Everyone in Halcyon Works can use");
    expect(botAccessLine(bot({ createdByUser: { id: "u", name: "  " } as TeamBot["createdByUser"] }), "Platform", "Halcyon Works")).toBe("Platform can use");
  });
});

describe("team bot card", () => {
  const root = document.createElement("div");
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("offers a keyboard-focusable bot details control and unclips instructions longer than 100 lines", async () => {
    document.body.append(root);
    const instructions = [...Array.from({ length: 120 }, (_, i) => `Instruction ${i + 1}`), "Final agreement"].join("\n");
    const onAdd = vi.fn();
    act(() => render(h(BotCard, { bot: bot({ instructions, recommendedModel: "recommended",
      allowedActions: ["a", "b", "c", "d", "e", "last"] }),
      scope: "Platform", onAdd, onEdit: () => {}, onDelete: () => {} }), root));
    const details = root.querySelector<HTMLButtonElement>('[aria-label="Show details for Standup bot"]');
    if (!details) throw Error("Missing explicit bot details control");
    const text = [...root.querySelectorAll(".muted")].find(el => el.textContent?.endsWith("Final agreement")) as HTMLElement;
    expect(details.getAttribute("aria-expanded")).toBe("false");
    expect(text.style.overflow).toBe("hidden");
    expect(root.querySelector('[aria-label="Allowed actions"]')?.textContent).not.toContain("last");
    details.focus();
    await act(() => details.click());
    expect(root.querySelector('[aria-label="Hide details for Standup bot"]')).toBe(details);
    expect(document.activeElement).toBe(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
    expect(text.style.overflow).toBe("");
    expect(root.querySelector('[aria-label="Allowed actions"]')?.textContent).toContain("last");
    await act(() => details.click());
    expect(text.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(details);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("shows the owner line and a You can use pill", () => {
    document.body.append(root);
    act(() => render(h(BotCard, { bot: bot(), scope: "Platform", access: "Owner Aiko Tanaka · Platform can use", onAdd: async () => undefined, onEdit: () => {}, onDelete: () => {} }), root));
    expect(root.querySelector("[data-testid=bot-access]")?.textContent).toBe("Owner Aiko Tanaka · Platform can use");
    expect(root.textContent).toContain("You can use");
  });

  it("shows neither without an access line", () => {
    document.body.append(root);
    act(() => render(h(BotCard, { bot: bot(), scope: "Platform", onAdd: async () => undefined, onEdit: () => {}, onDelete: () => {} }), root));
    expect(root.querySelector("[data-testid=bot-access]")).toBeNull();
    expect(root.textContent).not.toContain("You can use");
  });
});


it("retires a pending team bot deletion when the Portal switches members on the same account", async () => {
  request.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.endsWith("/bots")) return { bots: [bot({ canEdit: true })], canPublish: true };
    if (method === "GET" && path.endsWith("/workspaces")) return { workspaces: [] };
    if (method === "DELETE") return {};
    throw new Error("Unexpected team bots fixture call");
  });
  const root = document.body.appendChild(document.createElement("div"));
  const show = (name: string) => render(h("div", null, h(ConfirmHost, null), h(SessionProvider, {
    session: { account: "fixture", me: { user: { id: name } }, org: { id: "o", name: "Fixture org" }, role: "admin" } as Session,
  }, h(TeamBots, null))), root);
  const open = () => root.querySelector<HTMLButtonElement>('[aria-label="Delete Standup bot"]');
  const confirm = () => [...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent?.trim() === "Delete bot");
  try {
    setAccount("fixture");
    await act(() => show("first-member"));
    await vi.waitFor(() => expect(open()).toBeTruthy());
    await act(() => open()?.click());
    const stale = await vi.waitFor(() => {
      const current = confirm();
      if (!current) throw new Error("Missing delete confirmation");
      return current;
    });
    await act(async () => { show("second-member"); stale.click(); });
    expect(request.mock.calls.filter(([, method]) => method === "DELETE")).toEqual([]);

    await vi.waitFor(() => expect(open()).toBeTruthy());
    await act(() => open()?.click());
    await act(() => confirm()?.click());
    expect(request.mock.calls.filter(([, method]) => method === "DELETE")).toEqual([["fixture", "DELETE", "/orgs/o/bots/bot_1", undefined]]);
  } finally {
    await act(() => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});

it.each([true, false])("retires just the confirmed deleted team bot (accepted: %s)", async accepted => {
  const account = accepted ? "confirmed-bot-delete" : "refused-bot-delete";
  const root = document.body.appendChild(document.createElement("div"));
  const deleted = bot({ id: "exact-deleted", role: "Removed standup role", canEdit: true });
  const neighbor = bot({ id: "same-name-neighbor", role: "Kept standup role", canEdit: true });
  const oldList = { bots: [deleted, neighbor], canPublish: true };
  let release!: (value: unknown) => void;
  const pending = new Promise(resolve => { release = resolve; });
  let reads = 0;
  request.mockImplementation(async (a, method, path) => {
    expect(a).toBe(account);
    if (method === "GET" && path.endsWith("/bots")) return ++reads === 1 ? oldList : pending;
    if (method === "GET" && path.endsWith("/workspaces")) return { workspaces: [] };
    expect([method, path]).toEqual(["DELETE", "/orgs/o/bots/exact-deleted"]);
    if (accepted) return {};
    throw { status: 503, message: "Deletion not confirmed" };
  });
  const card = (words: string) => [...root.querySelectorAll<HTMLElement>('ul[aria-label="Team bots"] > li')]
    .find(row => row.textContent?.includes(words));
  try {
    setAccount(account);
    await act(() => render(h("div", null, h(ConfirmHost, null), h(SessionProvider, {
      session: { account, me: { user: { id: "member" } }, org: { id: "o", name: "Fixture org" }, role: "admin" } as Session,
    }, h(TeamBots, null))), root));
    const oldCard = await vi.waitFor(() => {
      const row = card("Removed standup role");
      if (!row) throw new Error("Missing original bot");
      return row;
    });
    const remove = oldCard.querySelector<HTMLButtonElement>('[aria-label="Delete Standup bot"]');
    const edit = oldCard.querySelector<HTMLButtonElement>('[aria-label="Edit Standup bot"]');
    await act(() => remove?.click());
    const confirm = [...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent?.trim() === "Delete bot");
    expect(confirm).toBeDefined();
    await act(async () => { confirm?.click(); });
    await vi.waitFor(() => expect(request.mock.calls.filter(([, method]) => method === "DELETE")).toHaveLength(1));
    if (!accepted) {
      expect(card("Removed standup role")).toBeDefined();
      expect(reads).toBe(1);
      return;
    }
    await vi.waitFor(() => expect(reads).toBe(2));
    expect(card("Removed standup role"), "Confirmed deletion must retire only that bot").toBeUndefined();
    expect(card("Kept standup role")).toBeDefined();
    await act(async () => { release(oldList); await pending; });
    expect(card("Removed standup role")).toBeUndefined();
    expect(card("Kept standup role")).toBeDefined();
    await act(() => { edit?.click(); remove?.click(); });
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(request.mock.calls.filter(([, method]) => method === "DELETE")).toEqual([
      [account, "DELETE", "/orgs/o/bots/exact-deleted", undefined],
    ]);
  } finally {
    release(oldList);
    await act(() => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});

it.each([false, true])("retries the team bot workspace list without changing its draft or audience (editing: %s)", async editing => {
  const root = document.body.appendChild(document.createElement("div"));
  const account = editing ? "bot-roster-edit" : "bot-roster-new";
  const org = { id: "roster-org", name: "Roster fixture" };
  const workspaces = { workspaces: [{ id: "team", name: "Team workspace" }, { id: "other", name: "Other workspace" }] };
  let finish!: (value: unknown) => void;
  const held = new Promise(resolve => { finish = resolve; });
  const rosterPath = "/orgs/roster-org/workspaces";
  let reads = 0;
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  request.mockImplementation(async (a, method, path) => {
    expect([a, method]).toEqual([account, "GET"]);
    if (path === "/orgs/roster-org/bots") return { bots: [bot({ canEdit: true, workspaceId: "team" })], canPublish: true };
    if (path === rosterPath) {
      if (++reads === 1) throw { status: 503, message: "Fixture workspace list unavailable" };
      return held;
    }
    throw new Error("Unexpected bot roster request");
  });
  try {
    setAccount(account);
    await act(() => render(h(SessionProvider, {
      session: { account, me: { user: { id: "member" } }, org, role: "admin" } as Session,
    }, h(TeamBots, null)), root));
    await vi.waitFor(() => button(editing ? "Edit Standup bot" : "New team bot"));
    await act(() => button(editing ? "Edit Standup bot" : "New team bot").click());
    const instructions = root.querySelector<HTMLTextAreaElement>('textarea[rows="7"]')!;
    const audience = root.querySelector<HTMLSelectElement>("select")!;
    await act(() => { instructions.value = "Keep this team bot draft"; instructions.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent, "Unavailable workspace choices need a visible recovery").toContain("Could not check workspaces");
    expect(audience.value).toBe(editing ? "team" : "");
    const retry = button("Retry workspaces");
    await act(() => { retry.click(); retry.click(); });
    expect(reads).toBe(2);
    expect(root.textContent).toContain("Checking workspaces");
    await act(async () => { finish(workspaces); await held; });
    await vi.waitFor(() => expect([...audience.options].map(o => o.textContent)).toContain("Team workspace"));
    expect(audience.value).toBe(editing ? "team" : "");
    expect(instructions.value).toBe("Keep this team bot draft");
    await act(() => retry.click());
    expect(reads).toBe(2);

    await act(() => { button("Cancel").click(); retry.click(); });
    expect(reads).toBe(2);
    expect(request.mock.calls.map(([, method, path]) => [method, path]).sort()).toEqual([
      ["GET", "/orgs/roster-org/bots"], ["GET", rosterPath], ["GET", rosterPath],
    ].sort());
  } finally {
    finish(workspaces);
    await act(() => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});

it("keeps a reopened team's bot draft when the previous save completes", async () => {
  let finish = () => {};
  const saved = new Promise<void>(resolve => { finish = resolve; });
  request.mockImplementation(async (_account, method, path) => {
    if (method === "GET" && path.endsWith("/bots")) return { bots: [bot({ canEdit: true, instructions: "Review our team standup notes." })], canPublish: true };
    if (method === "GET" && path.endsWith("/workspaces")) return { workspaces: [] };
    if (method === "PATCH") { await saved; return { bot: bot({ canEdit: true }) }; }
    throw new Error("Unexpected team bots fixture call");
  });
  const root = document.body.appendChild(document.createElement("div"));
  const clickNamed = (name: string) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
    if (!button) throw new Error(`Missing button ${name}`);
    button.click();
  };
  try {
    setAccount("fixture");
    await act(() => render(h(SessionProvider, {
      session: { account: "fixture", me: { user: { id: "member" } }, org: { id: "o", name: "Fixture org" }, role: "admin" } as Session,
    }, h(TeamBots, null)), root));
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Edit Standup bot"]')).not.toBeNull());
    await act(() => clickNamed("Edit Standup bot"));
    await act(() => clickNamed("Save bot"));
    expect(request.mock.calls.filter(([, method]) => method === "PATCH")).toHaveLength(1);
    await act(() => clickNamed("Cancel"));
    await act(() => clickNamed("Edit Standup bot"));
    const input = [...document.querySelectorAll("input")].find(e => e.value === "Standup bot");
    if (!input) throw new Error("Missing reopened name field");
    await act(() => {
      input.value = "Unsaved standup draft";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { finish(); await saved; });
    await vi.waitFor(() => expect(request.mock.calls.filter(([, method, path]) => method === "GET" && path.endsWith("/bots"))).toHaveLength(2));
    expect([...document.querySelectorAll("input")].map(e => e.value)).toContain("Unsaved standup draft");
    expect(request.mock.calls.filter(([, method]) => method === "PATCH")).toHaveLength(1);
  } finally {
    finish();
    await act(() => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});


it("cancels a team bot edit before a stale Save can change the shared bot", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const close = vi.fn();
  const onSaved = vi.fn(async () => {});
  const draft = bot({ instructions: "Review our team standup notes." });
  const show = () => render(h(BotSheet, { org: "o", bot: draft, workspaces: [], onClose: close, onSaved }), root);
  const button = (name: string) => {
    const found = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent?.trim() === name);
    if (!found) throw new Error(`Missing button ${name}`);
    return found;
  };
  request.mockImplementation(async () => ({ bot: draft }));
  try {
    setAccount("fixture");
    await act(show);
    const staleSave = button("Save bot");
    await act(() => { button("Cancel").click(); staleSave.click(); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(request.mock.calls).toEqual([]);
    await act(() => render(null, root));
    await act(show);
    const freshSave = button("Save bot");
    await act(() => { freshSave.click(); freshSave.click(); });
    expect(request.mock.calls.map(([account, method, path]) => [account, method, path])).toEqual([["fixture", "PATCH", "/orgs/o/bots/bot_1"]]);
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  } finally {
    await act(() => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});

it.each(["", "Prepare a summary for our next meeting."])("saves only the latest valid team bot instructions (%j)", async instructions => {
  const root = document.body.appendChild(document.createElement("div"));
  const original = bot({ instructions: "Review our team standup notes." });
  const onSaved = vi.fn(async () => {});
  request.mockReset().mockResolvedValue({ bot: original });
  try {
    setAccount("exact-bot-save-fixture");
    await act(() => render(h(BotSheet, { org: "o", bot: original, workspaces: [], onClose: vi.fn(), onSaved }), root));
    const field = root.querySelector("textarea");
    const save = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save bot");
    if (!field || !save) throw new Error("Missing bot form controls");
    await act(() => {
      field.value = instructions;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      save.click(); save.click();
    });
    const saves = request.mock.calls.map(([account, method, path, body]) => [account, method, path, body.instructions]);
    expect(saves, "Team bot Save must use the final field before repaint").toEqual(instructions
      ? [["exact-bot-save-fixture", "PATCH", "/orgs/o/bots/bot_1", instructions]] : []);
    if (instructions) {
      await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    } else {
      expect(root.textContent).toContain("Write what the bot should do.");
      expect(onSaved).not.toHaveBeenCalled();
    }
  } finally {
    await act(() => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});

it("adds a team bot once per deliberate action even before the button repaints", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish = (_value: { conversationId: string } | undefined) => {};
  const pending = new Promise<{ conversationId: string } | undefined>(resolve => { finish = resolve; });
  const onAdd = vi.fn<() => Promise<{ conversationId: string } | undefined>>()
    .mockReturnValueOnce(pending).mockResolvedValue({ conversationId: "new-chat" });
  try {
    await act(() => render(h(BotCard, { bot: bot(), scope: "Platform", onAdd, onEdit: () => {}, onDelete: () => {} }), root));
    const add = root.querySelector<HTMLButtonElement>('button[aria-label="Add Standup bot to my agent"]');
    if (!add) throw new Error("Missing Add to My Agent");
    await act(() => { add.click(); add.click(); });
    expect(onAdd).toHaveBeenCalledTimes(1);
    await act(async () => { finish(undefined); await pending; });
    expect(root.textContent).not.toContain("Added to your agent.");
    await act(() => add.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Added to your agent."));
    expect(onAdd).toHaveBeenCalledTimes(2);
  } finally {
    finish(undefined);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([true, false])("keeps unsaved bot instructions on incidental close (Escape: %s)", async viaEscape => {
  const root = document.body.appendChild(document.createElement("div"));
  const close = vi.fn();
  const onSaved = vi.fn(async () => {});
  const original = bot({ instructions: "Review the project notes." });
  const show = () => render(h(BotSheet, { org: "o", bot: original, workspaces: [], onClose: close, onSaved }), root);
  const find = (selector: string) => root.querySelector<HTMLButtonElement>(selector);
  const text = "Draft: summarize work for the next meeting.";
  try {
    request.mockClear();
    await act(show);
    const field = root.querySelector("textarea");
    const x = find('button[aria-label="Close"]');
    if (!field || !x) throw new Error("Missing bot form controls");
    field.focus();
    await act(() => {
      field.value = text;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      if (viaEscape) field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      else x.click();
    });
    expect(close).not.toHaveBeenCalled();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Unsaved team bot changes");
    expect(root.querySelector("textarea")).toBe(field);
    expect(field.value).toBe(text);
    const cancel = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Cancel");
    if (!cancel) throw new Error("Missing Cancel");
    await act(() => cancel.click());
    expect(close).toHaveBeenCalledTimes(1);
    await act(() => render(null, root));
    await act(show);
    await act(() => find('button[aria-label="Close"]')?.click());
    expect(close).toHaveBeenCalledTimes(2);
    expect(request).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps a bot card's Add quiet: no primary button on the card", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(() => render(h(BotCard, { bot: bot(), scope: "Platform", onAdd: async () => undefined, onEdit: () => {}, onDelete: () => {} }), root));
    expect(root.querySelector('button[aria-label="Add Standup bot to my agent"]')).toBeTruthy();
    expect(root.querySelectorAll("button.primary").length).toBe(0);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("keeps model, schedule and allowed actions under More options, open by itself when the bot uses one", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const more = () => [...document.querySelectorAll<HTMLButtonElement>(".mini-disc-head")].find(b => b.textContent?.includes("More options"));
  const label = (text: string) => [...document.querySelectorAll("label")].some(l => l.textContent?.includes(text));
  try {
    await act(() => render(h(BotSheet, { org: "o", bot: null, workspaces: [], onClose: vi.fn(), onSaved: async () => {} }), root));
    expect(more()?.getAttribute("aria-expanded")).toBe("false");
    // Nothing is removed: the fields stay mounted in the closed fold, and one press shows them.
    expect(label("Recommended model (optional)")).toBe(true);
    expect(label("Allowed actions (optional, one per line)")).toBe(true);
    await act(() => { more()?.click(); });
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    await act(() => render(null, root));
    forgetFolds(); // the press above is remembered; start from no choice so only the saved model opens it

    await act(() => render(h(BotSheet, { org: "o", bot: bot({ recommendedModel: "claude-sonnet-5-5" }), workspaces: [], onClose: vi.fn(), onSaved: async () => {} }), root));
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
