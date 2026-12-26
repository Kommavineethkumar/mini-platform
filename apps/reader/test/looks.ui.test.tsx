// @vitest-environment happy-dom
// Who has looked at a review (Labs): two people's Readers over one fake shared room, in the panel and on the start screen.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AT_REVIEW, makePortal, reviewMini } from "./looks-kit";
import { KEY, makeSpace, openReader, type Page, PDF, personScope, viewer } from "./team-kit";
import { createHash } from "node:crypto";

const HASH = createHash("sha256").update(PDF).digest("hex");
vi.setConfig({ testTimeout: 20_000 });
let space: ReturnType<typeof makeSpace>, portal: ReturnType<typeof makePortal>;
const pages: Page[] = [];
beforeEach(() => { space = makeSpace(); portal = makePortal(); });
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.useRealTimers(); document.body.innerHTML = ""; });

type Mini = ReturnType<typeof reviewMini>;
const open = async (mini: Mini, params: object = AT_REVIEW, first = ".pages") => { const p = await openReader(mini, "", PDF, params, first); pages.push(p); return p; };
const part = (p: Page) => p.root.querySelector(".looks")?.textContent ?? "";
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
const askFor = (names: string[], day = "", by = "asha") => space.write(KEY, by, [{ op: "set", id: `ask:${by}:review`, value: { v: 1, name: `${by[0]?.toUpperCase()}${by.slice(1)}`, people: names.map((n) => ({ id: n.toLowerCase(), name: n })), ...(day ? { day } : {}) } }]);
const say = (by: string, says: string, more: object = {}) => space.write(KEY, by, [{ op: "set", id: `answer:${by}:review`, value: { v: 1, name: `${by[0]?.toUpperCase()}${by.slice(1)}`, answers: [{ rev: 1, hash: HASH, says, ...more }] } }]);
const tick = async (p: Page, name: string) => { const box = p.all(".look-who label").find((l) => l.textContent?.startsWith(name))?.querySelector("input"); await act(async () => { box?.click(); }); };
const rooms = () => space.opened.filter((o) => o.name === "review-looks");

describe("in the review panel", () => {
  it("asks, answers, asks again on a new revision, and closes only by a press", async () => {
    portal.comment("figures", "Ben", 2);
    const asha = await open(reviewMini(space, portal, "Asha")), ben = await open(reviewMini(space, portal, "Ben"));
    expect(rooms().every((o) => JSON.stringify(o.opts) === JSON.stringify({ presenceMs: 0, notifySetConfirmation: true }))).toBe(true);
    await settle();
    expect(ben.root.querySelector(".looks")).toBeNull(); // nothing until somebody is asked

    await asha.press("Ask teammates to look…");
    await asha.says("Everyone in Studio can see who is asked");
    await asha.says("Chen");
    expect(asha.all(".look-who label").map((l) => l.textContent)).toEqual(["Ben", "Chen"]); // not Vera, who may only look
    expect(asha.button("Ask teammate")?.disabled).toBe(true);
    expect(document.activeElement).toBe(asha.root.querySelector(".look-who input")); // the people, not the day below them
    await tick(asha, "Ben");
    const date = asha.root.querySelector('.look-ask input[type="date"]') as HTMLInputElement;
    Object.defineProperty(date, "validity", { configurable: true, value: { badInput: true } }); // a day typed halfway: the browser gives no value for it
    await asha.press("Ask teammate");
    await asha.says("That day is not finished.");
    Reflect.deleteProperty(date, "validity");
    await tick(asha, "Chen");
    await asha.press("Ask 2 teammates");
    await asha.says("0 of 2 looked");
    expect(document.activeElement?.textContent).toBe("Close this round"); // the button that was pressed is gone
    expect(JSON.stringify(space.entries())).not.toContain("Plan"); // no title goes into the room

    await ben.says("0 of 2 looked");
    expect(part(ben)).toContain("Has not looked yet");
    await ben.press("Needs changes…");
    expect(document.activeElement?.id).toBe("look-line");
    await ben.key(document.activeElement, "Escape"); // leaves the line, not the panel
    expect(ben.root.querySelector("#look-line")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Looks good");
    await ben.press("Needs changes…");
    await ben.type(ben.root.querySelector("#look-line"), "See page 2");
    await ben.press("Say it needs changes");
    await asha.says("1 of 2 looked, 1 needs changes");
    expect(part(asha)).toContain("See page 2");
    expect(asha.button("Show Ben’s comment")).toBeTruthy();
    expect(ben.button("Close this round")).toBeUndefined();

    await ben.press("Looks good");
    say("chen", "good");
    await asha.says("Both looked, looks good to all");
    expect(part(asha)).not.toContain("Closed");
    expect(asha.button("Close this round")?.classList.contains("primary")).toBe(true);
    expect(ben.root.contains(document.activeElement)).toBe(true);
    await ben.press("Take back");
    await asha.says("1 of 2 looked");
    await ben.press("Looks good");
    await asha.press("Close this round");
    await ben.says("Closed by Asha, for revision 1.");
    expect(ben.button("Take back")).toBeUndefined();
    expect(asha.button("Ask again…")).toBeTruthy();
  });

  it("keeps an answer with its revision when a new one comes", async () => {
    askFor(["Ben"]);
    say("ben", "good");
    portal.revise();
    const ben = await open(reviewMini(space, portal, "Ben"), { review: { reviewId: "review", revision: 2, page: 1 } });
    await ben.says("You have not looked yet");
    expect(ben.root.querySelector(".looks details")?.textContent).toContain("Ben, for revision 1Looks good");
    await ben.press("Looks good");
    await ben.says("You looked: looks good");
    expect(space.entries().find((e) => e.id === "answer:ben:review")?.value).toMatchObject({ answers: [{ rev: 2, says: "good" }, { rev: 1, says: "good" }] });
  });

  it("does not take an answer for the newest revision while an older one is on screen", async () => {
    askFor(["Ben"]);
    portal.revise();
    const ben = await open(reviewMini(space, portal, "Ben"));
    await ben.says("Open revision 2 to say how it looks.");
    expect(ben.button("Looks good")).toBeUndefined();
  });

  it("lets a viewer see, and gives them nothing to press", async () => {
    askFor(["Ben"], "2020-01-02");
    const vera = await open(reviewMini(space, portal, "Vera", viewer));
    await vera.says("Overdue since Jan 2, 2020");
    await vera.says("You can see the answers here, but not give one.");
    expect(vera.all(".looks button")).toEqual([]);
  });

  it("shows what was seen last while offline, with nothing to press, and goes on afterwards", async () => {
    askFor(["Ben"]);
    const mini = reviewMini(space, portal, "Ben"), ben = await open(mini);
    await ben.says("You have not looked yet");
    await act(async () => { mini.collab.become("offline"); });
    await ben.says("This is what your Mini saw last.");
    expect(part(ben)).toContain("You have not looked yet");
    expect(ben.button("Looks good")).toBeUndefined();
    await act(async () => { mini.collab.become("live"); });
    expect(ben.button("Looks good")).toBeTruthy();
  });

  it("keeps the line being written when the connection is gone for a moment", async () => {
    askFor(["Ben"]);
    const mini = reviewMini(space, portal, "Ben"), ben = await open(mini);
    await ben.press("Needs changes…");
    await ben.type(ben.root.querySelector("#look-line"), "The totals on page 2 are last year's");
    await act(async () => { mini.collab.become("offline"); });
    await ben.says("This is what your Mini saw last.");
    await act(async () => { mini.collab.become("live"); });
    expect(ben.root.querySelector<HTMLInputElement>("#look-line")?.value).toBe("The totals on page 2 are last year's");
    await ben.press("Say it needs changes");
    await ben.says("You looked: needs changes");
    expect(JSON.stringify(space.entries())).toContain("The totals on page 2 are last year's");
  });

  it("keeps the line being written when a newer revision opens, and asks before the panel closes with it", async () => {
    askFor(["Ben"]);
    const mini = reviewMini(space, portal, "Ben"), ben = await open(mini), LINE = "The totals on page 2 are last year's";
    await ben.press("Needs changes…");
    await ben.type(ben.root.querySelector("#look-line"), LINE);
    portal.revise();
    await ben.press("Refresh comments");
    await ben.says("Open revision 2 to say how it looks.");
    await ben.press("Open revision 2");
    await ben.says("Revision 2 of 2");
    expect(ben.root.querySelector<HTMLInputElement>("#look-line")?.value).toBe(LINE);

    await ben.key(ben.root.querySelector(".rev-line"), "Escape");
    await ben.says("Close review?");
    await ben.press("Keep editing");
    await ben.press("Say it needs changes");
    await ben.says("You looked: needs changes");
    expect(space.entries().find((e) => e.id === "answer:ben:review")?.value).toMatchObject({ answers: [{ rev: 2, says: "changes", line: LINE }] });
    await ben.key(ben.root.querySelector(".rev-line"), "Escape");
    expect(ben.root.textContent).not.toContain("Close review?");
  });

  it("keeps what was typed while the answer was on its way", async () => {
    askFor(["Ben"]);
    const mini = reviewMini(space, portal, "Ben"), ben = await open(mini);
    await ben.press("Needs changes…");
    const field = () => ben.root.querySelector<HTMLInputElement>("#look-line");
    await ben.type(field(), "Page 2");
    const form = field()?.closest("form");
    await act(async () => { form?.requestSubmit(); if (field()) { (field() as HTMLInputElement).value = "Page 2 and page 5"; field()?.dispatchEvent(new Event("input", { bubbles: true })); } });
    await ben.says("You looked: needs changes");
    expect(JSON.stringify(space.entries())).toContain("Page 2");
    expect(field()?.value).toBe("Page 2 and page 5");
    await ben.press("Say it needs changes");
    await settle();
    expect(JSON.stringify(space.entries())).toContain("Page 2 and page 5");
    expect(field()).toBeNull();
  });

  it("shows the words again when the round is closed while they are being written", async () => {
    const asha = await open(reviewMini(space, portal, "Asha")), copied: string[] = [];
    askFor(["Ben"]);
    const ben = await open(reviewMini(space, portal, "Ben"));
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => { copied.push(t); });
    await ben.press("Needs changes…");
    await ben.type(ben.root.querySelector("#look-line"), "Shorter title please");
    await asha.press("Close this round");
    await ben.says("Your answer was not sent, because this round was closed:");
    expect(part(ben)).toContain("Shorter title please");
    expect(part(asha)).not.toContain("Shorter title please");
    await ben.press("Copy");
    expect(copied).toEqual(["Shorter title please"]);
    await ben.press("Put away");
    expect(part(ben)).not.toContain("Shorter title please");
  });

  it("keeps the words when a second press comes while the first is on its way and is refused", async () => {
    askFor(["Ben"]);
    const mini = reviewMini(space, portal, "Ben"), ben = await open(mini);
    await ben.press("Needs changes…");
    const field = () => ben.root.querySelector<HTMLInputElement>("#look-line");
    await ben.type(field(), "Page 2");
    space.refuse("network_error");
    const form = field()?.closest("form");
    await act(async () => { form?.requestSubmit(); form?.requestSubmit(); });
    await ben.says("That did not go through. Try again.");
    expect(field()?.value).toBe("Page 2");
    expect(mini.did).toEqual([]);
  });

  it("keeps a line begun while \"Looks good\" was on its way, and does not say it was sent", async () => {
    askFor(["Ben"]);
    const mini = reviewMini(space, portal, "Ben"), ben = await open(mini);
    await ben.says("You have not looked yet");
    const field = () => ben.root.querySelector<HTMLInputElement>("#look-line");
    let go = () => {};
    space.hold(new Promise<void>((r) => { go = r; }));
    await ben.press("Looks good");
    await ben.press("Needs changes…");
    await ben.type(field(), "Page 2");
    await ben.press("Say it needs changes"); // the first is still on its way
    expect(field()?.value).toBe("Page 2");
    space.hold(null);
    await act(async () => { go(); });
    await ben.says("You looked: looks good");
    expect(field()?.value).toBe("Page 2");
    expect(mini.did).toEqual(["said it looks good"]);
    await ben.press("Say it needs changes");
    await ben.says("You looked: needs changes");
    expect(field()).toBeNull();
  });

  it("says so when the project can hold no more, and when a press did not go through", async () => {
    askFor(["Ben"]);
    const ben = await open(reviewMini(space, portal, "Ben"));
    await ben.says("You have not looked yet");
    space.refuse("collab_too_large");
    await ben.press("Looks good");
    await ben.says("This project keeps as many of these as it can hold.");
    space.refuse("network_error");
    await ben.press("Looks good");
    await ben.says("That did not go through. Try again.");
    space.refuse(null);
    await ben.press("Looks good");
    await ben.says("You looked: looks good");
    expect(ben.root.querySelector(".looks [role=alert]")).toBeNull();
  });

  it("passes over what somebody wrote for somebody else, and shows text as text", async () => {
    askFor(["Ben"]);
    space.write(KEY, "chen", [
      { op: "set", id: "answer:ben:review", value: { v: 1, name: "Ben", answers: [{ rev: 1, hash: HASH, says: "good" }] } },
      { op: "set", id: "ask:chen:review", value: { v: 1, name: "Chen", people: [{ id: "x", name: "Nobody" }], closed: 1 } },
      { op: "set", id: "answer:chen:review", value: { v: 1, name: "<b>Chen</b>", answers: [{ rev: 1, hash: HASH, says: "changes", line: "<img src=x>" }, null, 4] } },
    ]);
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("Ben has not looked yet");
    await settle();
    expect(part(asha)).toContain("Also looked, without being asked:⬢<b>Chen</b>Needs changes<img src=x>");
    expect(part(asha)).not.toContain("Nobody");
    expect(asha.root.querySelector(".looks img")).toBeNull();
  });

  it("shows a round by somebody who manages the project once the Portal says that they do", async () => {
    portal.state.managers.push("chen");
    askFor(["Ben"], "", "chen");
    const ben = await open(reviewMini(space, portal, "Ben"));
    await ben.says("Asked by Chen");
  });

  it("goes with the project when the person does", async () => {
    askFor(["Ben"]);
    const mini = reviewMini(space, portal, "Ben"), ben = await open(mini);
    await ben.says("You have not looked yet");
    mini.context.project = "prj_other";
    await act(async () => { mini.collab.moveTo(personScope("Ben", { key: "other", projectId: "prj_other" })); mini.emit("context", mini.context); });
    await settle();
    expect(ben.root.querySelector(".looks")).toBeNull();
    expect(rooms()).toHaveLength(1);
  });

  it("says aloud that the round is full, as the other boxes turn off", async () => {
    portal.state.members = ["Asha", ...Array.from({ length: 21 }, (_, i) => `Reader ${String.fromCharCode(65 + i)}`)];
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("Nobody has been asked to look yet.");
    await asha.press("Ask teammates to look…");
    await asha.says("Reader U");
    for (let i = 0; i < 19; i++) await tick(asha, `Reader ${String.fromCharCode(65 + i)}`);
    const full = "20 people is the most for one round.";
    const spoken = () => asha.all(".look-who [role=status]").find((x) => x.textContent === full);
    const waiting = asha.all(".look-who [role=status]");
    expect(spoken()).toBeUndefined();
    await tick(asha, "Reader T");
    expect(asha.all(".look-who input:disabled")).toHaveLength(1);
    // In an element that was there already: one that arrives with its words is often not said.
    expect(spoken()).toBeTruthy();
    expect(waiting).toContain(spoken());
  });
  it("says when the members did not come, and offers those seen in the review", async () => {
    portal.comment("figures", "Dev", 2);
    const asha = await open(reviewMini(space, portal, "Asha"));
    await asha.says("Nobody has been asked to look yet.");
    portal.state.failing = true;
    await asha.press("Ask teammates to look…");
    await asha.says("Reader could not load who is in Studio. These people are in this review.");
    expect(asha.all(".look-who label").map((l) => l.textContent)).toEqual(["Dev"]);
    // Said aloud too, as "Checking who is in Studio…" was before it.
    expect(asha.all(".look-who [role=status]").map((x) => x.textContent).join()).toContain("Reader could not load who is in Studio.");
    portal.state.failing = false;
    await asha.press("Try again");
    await asha.says("Chen");
  });

  it("goes from one open comment to the next, and back, whoever wrote them", async () => {
    portal.comment("figures", "Ben", 2);
    portal.comment("title", "Ben", 1);
    portal.comment("done", "Ben", 1);
    space.write(KEY, "asha", [{ op: "set", id: "done:review:done", value: { v: 1, state: "resolved", name: "Asha", replies: 0 } }]);
    const asha = await open(reviewMini(space, portal, "Asha")), ben = await open(reviewMini(space, portal, "Ben"));
    await asha.says("2 open");
    await asha.press("Next open comment");
    await asha.says("1 of 2: Ben, page 1");
    expect(asha.root.querySelector("[data-shown]")?.getAttribute("data-note")).toBe("title");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Next open comment"); // it can be pressed again
    await asha.press("Next open comment");
    await asha.says("2 of 2: Ben, page 2");
    await asha.press("Previous open comment");
    await asha.says("1 of 2: Ben, page 1");
    await ben.says("2 open"); // the same for everyone
  });

  it("opens nothing with the switch off", async () => {
    askFor(["Asha", "Ben"]);
    const ben = await open(reviewMini(space, portal, "Ben", {}, {}));
    await settle();
    expect(ben.root.querySelector(".looks, .open-bar")).toBeNull();
    expect(rooms()).toHaveLength(0);
  });
});

describe("on the start screen", () => {
  const start = (mini: Mini) => open(mini, {}, ".empty-state");
  const rows = (p: Page) => p.all('[aria-label="Reviews in this project"] .ropen').map((b) => `${b.querySelector(".rt")?.textContent}: ${b.querySelector(".rm")?.textContent}`);
  it("puts what waits for me first and opens it", async () => {
    portal.state.reviews = [{ id: "newer", title: "Newer" }];
    askFor(["Ben", "Chen"], "2020-01-02");
    const ben = await start(reviewMini(space, portal, "Ben"));
    await ben.says("Reviews in this project (1 waits for you)");
    expect(rows(ben)).toEqual(["Plan: Waits for you · Overdue since Jan 2, 2020 · Revision 1", "Newer: Revision 1"]);
    await act(async () => { say("ben", "good"); });
    expect(rows(ben)).toEqual(["Newer: Revision 1", "Plan: 1 of 2 looked · Overdue since Jan 2, 2020 · Revision 1"]);
    await act(async () => { ben.all(".ropen")[1]?.click(); });
    await ben.says("Who has looked");
  });
  it("is not there without reviews, with the switch off, or in a personal copy", async () => {
    const off = await start(reviewMini(space, portal, "Ben", {}, {}));
    const alone = reviewMini(space, portal, "Ben", { kind: "personal", self: undefined });
    Object.assign(alone.context, { org: undefined, project: undefined });
    alone.context.workspace = "personal";
    const personal = await start(alone);
    await settle();
    expect(rows(off)).toEqual([]);
    expect(rows(personal)).toEqual([]);
    portal.state.failing = true;
    const failing = await start(reviewMini(space, portal, "Ben"));
    await settle();
    expect(rows(failing)).toEqual([]);
    expect(rooms()).toHaveLength(0);
  });
});
