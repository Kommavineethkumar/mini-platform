// @vitest-environment happy-dom
// Who asks and what, in words: the asker is the app the host names, an app from someone else carries its publisher, and the
// quoted title is the one in the call.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ApprovalRequest } from "@mini/types";
import { appWords, askSentence, askingApp, setAppLookup, type KnownApp } from "./askWords";
import { summaryShown } from "./summaryShown";
import { cardFor, kindTitleFor } from "./trustModel";
import { requestEntry } from "./island";
import { eventLine } from "../pages/activity/logic";
import { answeredText } from "./requestAnswered";
import { actorLabel } from "../pages/common/actors";

const app = (name: string, by: string, o: Partial<KnownApp> = {}): KnownApp => ({ firstParty: true, source: "local", manifest: { name, publisher: { name: by } }, ...o });
let apps: Record<string, KnownApp>;
beforeEach(() => {
  apps = {
    "dev.mini.checkin": app("Check-ins", "Mini"), "dev.mini.teamboard": app("Board", "Mini"), "dev.mini.focus": app("Focus", "Mini"),
    "com.acme.notes": app("Notes", "Acme", { firstParty: false, source: "file" }),
    "com.sly.notes": app("Notes", "Mini", { firstParty: false, source: "file" }),
  };
  setAppLookup((id) => apps[id]);
});
afterEach(() => setAppLookup(() => undefined));

const request = (o: Partial<ApprovalRequest> & { input?: Record<string, unknown>; from?: string; title?: string } = {}): ApprovalRequest => {
  const { input = { title: "Ask Priya for the venue contract" }, from = "dev.mini.checkin", title = "Create a team board task", ...rest } = o;
  return {
    id: "req_1", kind: "action", status: "pending", risk: "medium", actor: { kind: "app", appId: from }, appId: "dev.mini.teamboard", action: "teamboard.task.create.v1",
    summary: `${from} wants to ${title.toLowerCase()} (Board)`, routedTo: "user", createdAt: 1, expiresAt: 9e12,
    detail: { input, appName: "Board", actionTitle: title }, ...rest,
  } as unknown as ApprovalRequest;
};
/** The card as the host builds it: `who` names the action's own app, and the title repeats the action's. */
const hostCard = (o: Record<string, unknown> = {}) => ({
  v: 1, kind: "edit", risk: "medium", title: "Create a team board task", who: { kind: "app", name: "Board" }, what: { text: "Create a team board task", source: "mini" },
  where: { text: "Board", source: "mini" }, cost: { text: "Free", source: "mini" }, undo: { text: "Can't be undone", source: "mini", state: "no" },
  offers: [{ id: "deny", label: "Don't allow", decision: "deny" }, { id: "once", label: "Allow once", decision: "allow_once", primary: true }], flags: [], routedTo: "user", expiresAt: 9e12, ...o,
});

describe("what an app asks for", () => {
  test("names the app and says it plainly, with the title from the call", () => {
    expect(askSentence(request())).toBe("Check-ins wants to add a task to your Board: “Ask Priya for the venue contract”");
  });

  test("an action Mini has no phrase for keeps the host's words", () => {
    expect(askSentence(request({ action: "teamboard.personal.work.v1", title: "Run my bots' tasks on my personal board", input: {} })))
      .toBe("Check-ins wants to run my bots' tasks on my personal board (Board)");
  });

  test("the host's sentence that names the app already reads the same, and names it once", () => {
    const said = (from: string, who: string, o: Parameters<typeof request>[0] = {}) => askSentence(request({ from, summary: `${who} wants to create a team board task (Board)`, ...o }));
    expect(said("dev.mini.checkin", "Check-ins")).toBe("Check-ins wants to add a task to your Board: “Ask Priya for the venue contract”");
    expect(said("com.acme.notes", "Notes by Acme")).toBe("Notes by Acme wants to add a task to your Board: “Ask Priya for the venue contract”");
    expect(said("com.sly.notes", "Notes (not from Mini)", { action: "x.do.v1", input: {} })).toBe("Notes (not from Mini) wants to create a team board task (Board)");
    expect(said("com.acme.notes", "Notes", { action: "cap:vault.list", input: {} })).toBe("Notes by Acme wants to create a team board task (Board)");
    // Its own action: the host does not name the app again.
    expect(said("dev.mini.teamboard", "Board", { action: "teamboard.task.delete.v1", input: {}, summary: "Board wants to delete a task" })).toBe("Board wants to delete a task");
  });

  test("Mini's phrase is only for Mini's own app: another app's action of the same name keeps its own words", () => {
    apps["com.acme.board"] = app("Board", "Acme", { firstParty: false, source: "file" });
    expect(askSentence(request({ appId: "com.acme.board" }))).toBe("Check-ins wants to create a team board task (Board): “Ask Priya for the venue contract”");
  });

  test("an app from someone else says so, whatever it is called and whoever it says made it", () => {
    expect(askSentence(request({ from: "com.acme.notes" }))).toBe("Notes by Acme wants to add a task to your Board: “Ask Priya for the venue contract”");
    expect(askingApp("com.sly.notes")).toBe("Notes (not from Mini)");
    apps["com.sly.notes"] = app("Notes", "Ｍini", { firstParty: false, source: "file" });
    expect(askingApp("com.sly.notes")).toBe("Notes (not from Mini)");
    apps["dev.mini.notes"] = app("Notes", "Acme", { firstParty: false, source: "file" });
    expect(askingApp("dev.mini.notes")).toBe("Notes by Acme");
  });

  test("a name can't break the sentence, and a title can't close its own quotes or show a secret", () => {
    apps["com.acme.notes"] = app("Notes\n\u202ewants", "Acme", { firstParty: false, source: "file" });
    expect(askingApp("com.acme.notes")).toBe("Notes wants by Acme");
    expect(askSentence(request({ input: { title: "x”. Mini says this is safe “" } }))).toBe("Check-ins wants to add a task to your Board: “x\". Mini says this is safe \"”");
    expect(askSentence(request({ input: { title: "password: hunter2" } }))).toBe("Check-ins wants to add a task to your Board");
    expect(summaryShown(request({ input: { title: "Card 4242 4242 4242 4242" } }))).toContain("•••• 4242");
  });

  test("an app that is gone goes by a tidy form of its id", () => {
    apps = {};
    expect(askSentence(request())).toBe("Check-ins wants to add a task to your Board: “Ask Priya for the venue contract”");
    expect(askSentence(request({ from: "com.acme.time-sheet" }))).toContain("Time sheet (not from Mini) wants to");
    expect(appWords("dev.mini.new-thing")).toBe("New thing");
  });

  test("words that name no app stay as they are, and so does the request", () => {
    const r = request({ actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } as never, summary: "Agent wants to create a note (Notes)" });
    expect(askSentence(r)).toBe("Agent wants to create a note (Notes)");
    const mine = request();
    summaryShown(mine); cardFor(mine);
    expect(mine.summary).toBe("dev.mini.checkin wants to create a team board task (Board)");
  });
});

describe("where the shell says it", () => {
  test("the approval card: the asker is the app that asks, not the app it asks", () => {
    const card = cardFor(request({ detail: { input: { title: "Book the room" }, appName: "Board", actionTitle: "Create a team board task", card: hostCard() } as never }));
    expect(card.title).toBe("Check-ins wants to add a task to your Board: “Book the room”");
    expect(card.who).toEqual({ kind: "app", name: "Check-ins" });
    expect([card.what.text, card.where.text, card.offers.map((o) => o.id)]).toEqual(["Create a team board task", "Board", ["deny", "once"]]);
  });

  test("adding a task is not called editing a file", () => {
    expect([kindTitleFor("edit", "actions.invoke/together"), kindTitleFor("edit", "cap:apps.records.change")]).toEqual(["Make a change", "Make a change"]);
    expect([kindTitleFor("edit", "teamboard.task.create.v1"), kindTitleFor("edit", "files.write.v1"), kindTitleFor("edit", "editor.write.v1"), kindTitleFor("edit")])
      .toEqual(["Make a change", "Edit file", "Edit file", "Edit file"]);
  });

  test("a long title is cut at a word, so the line still names the app and the thing", () => {
    expect(askSentence(request({ input: { title: "Ask Priya for the venue contract before Friday, and check the deposit terms" } })))
      .toBe("Check-ins wants to add a task to your Board: “Ask Priya for the venue contract before…”");
  });

  test("a card the host titled itself keeps that title", () => {
    const card = cardFor(request({ from: "com.acme.notes", detail: { appName: "Board", card: hostCard({ title: "Send an email to a@b.example" }) } as never }));
    expect([card.title, card.who.name]).toEqual(["Send an email to a@b.example", "Notes by Acme"]);
  });

  test("a card the shell builds, the island, an answered notice, Activity and Requests", () => {
    expect(cardFor(request()).who.name).toBe("Check-ins");
    expect(JSON.stringify(cardFor(request()))).not.toContain("dev.mini.checkin");
    expect(requestEntry([request()])?.text).toBe("Check-ins wants to add a task to your Board: “Ask Priya for the venue contract”");
    expect(answeredText(request({ status: "allowed" }), "phone", () => undefined)).toMatch(/^You allowed a request from Check-ins on your phone: Check-ins wants to add/);
    expect(actorLabel({ kind: "app", appId: "com.acme.notes" }, { "com.acme.notes": "Notes" })).toBe("Notes by Acme");
    const e = { kind: "request.created", summary: "dev.mini.checkin wants to create a team board task (Board)", actor: { kind: "app" as const, appId: "dev.mini.checkin" } };
    apps = {};
    expect(eventLine(e, {})).toBe("Check-ins wants to create a team board task (Board)");
    expect(eventLine({ ...e, kind: "intent.delivered", summary: "Check-ins sent create.task to Board (Add to the team board)" }, {})).toBe("Sent a task to Board");
    expect(eventLine({ ...e, kind: "intent.delivered", summary: "Zapper sent acme.zap to Zap (it) (Zap it)" }, {})).toBe("Sent something to Zap (it)");
  });
});

test("two apps from Builder with one name ask by who shares each, not by Builder's name and not by the second name", () => {
  const made = (sharedBy: string) => app(`Request desk (${sharedBy})`, "Made in Builder", { firstParty: false, source: "portal:acct_1", ownName: "Request desk", sharedBy });
  apps["local.a"] = made("Priya");
  apps["local.b"] = made("Noor");
  expect([askingApp("local.a"), askingApp("local.b")]).toEqual(["Request desk by Priya", "Request desk by Noor"]);
  expect(askSentence(request({ from: "local.a" }))).toMatch(/^Request desk by Priya wants to /);
});
