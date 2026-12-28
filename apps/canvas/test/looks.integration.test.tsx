// @vitest-environment happy-dom
// A design review from the first ask to the task that moves on, with four real people: one Portal, a Mini host for each, and the
// Canvas's own page as each of them. Asha asks Ben and Chen for a look, one press each; Ben answers on the board and Chen from the
// inbox; a comment becomes a task; the frame changes and both are asked again; it is agreed, and the frame's own task moves on.
// Vic, who may only view the board, sees all of it and is offered none. Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const CANVAS = "dev.mini.canvas", BOARD = "dev.mini.teamboard";
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 800 : 0; } });
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 600 : 0; } });
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The Canvas as one person: its own copy of the modules, on that person's real `mini`. */
async function page(m: Mini, params: Record<string, unknown> = {}) {
  vi.resetModules();
  const seen = new Proxy(m, { get: (t, k) => (k === "view" ? { ...t.view, params } : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: seen }));
  const before = new Set(document.body.children), [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const canvas = await until("the board", () => root.querySelector<HTMLCanvasElement>("canvas:not([hidden])"));
  const named = (b: HTMLElement, name: string) => b.textContent?.trim() === name || b.getAttribute("aria-label")?.startsWith(name);
  const inside = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => named(b, name) && !b.disabled);
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
  const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
  const shut = () => { for (const x of document.querySelectorAll('[role="menu"],[role="dialog"]')) x.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); };
  return {
    root, before, text: () => root.textContent ?? "", shut, dialogs,
    mark: () => root.querySelector<HTMLButtonElement>(".state-mark"),
    says: () => root.querySelector(".state-mark > span")?.textContent ?? "",
    toast: () => root.querySelector(".mini-toast")?.textContent ?? "",
    press: async (name: string, scope: () => ParentNode | null | undefined = () => root) => { (await until(name, () => { const s = scope(); return s && inside(s, name); })).click(); await wait(30); },
    /** The card of the frame's mark. The three pages share one document, so `mine` is what only this person's card says. */
    async card(mine: string) { const has = () => dialogs().find((d) => d.getAttribute("aria-label")?.startsWith("Who looked at") && d.textContent?.includes(mine)); if (!has()) (await until("the mark", () => root.querySelector<HTMLButtonElement>(".state-mark"))).click(); return until("the card", has); },
    /** The frame's own menu, then a row of where it stands. */
    async stand(label: string) {
      const row = async (words: string) => (await until(`the row ${words}`, () => rows().find((b) => b.textContent?.includes(words)))).click();
      canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX: 340, clientY: 290, bubbles: true, cancelable: true }));
      await wait(80);
      if (!rows().some((b) => b.textContent?.includes("Where this frame stands"))) rows().find((b) => b.textContent?.includes("More…"))?.click();
      await row("Where this frame stands"); await wait(30); await row(label);
    },
    leave() { shut(); render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a frame goes from the first ask to agreed, with one row for each person each time, and its task moves on", async () => {
  const t = await team({ people: ["Asha", "Ben", "Chen", { name: "Vic", role: "viewer" }], apps: [CANVAS, BOARD], project: "Launch" });
  const pages: { leave(): void }[] = [];
  try {
    const [asha, ben, chen, vic] = ["Asha", "Ben", "Chen", "Vic"].map((n) => t.of(n));
    if (!asha || !ben || !chen || !vic) throw new Error("nobody");
    const [a, b, v] = [await asha.mini(CANVAS), await ben.mini(CANVAS), await vic.mini(CANVAS)];
    await chen.mini(CANVAS);
    const shapes = await a.collab.room("canvas"), at = (over: object) => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 400, h: 300, rot: 0, fill: "none", stroke: "neutral", ...over });
    await shapes.update("seed:1", at({ kind: "frame", text: "Checkout" }));
    await shapes.update("seed:2", at({ parent: { id: "seed:1", pos: "V" }, x: 20, y: 40, w: 100, h: 60, text: "Pay" }));
    // The frame has a task of its own already, in work.
    const board = async () => (await a.portal.request<{ tasks: { id: string; title: string; column: string }[] }>(asha.account, "GET", `projects/${t.project}/board`)).tasks;
    const own = await a.call<{ task?: { id: string }; id?: string }>("teamboard.task.create.v1", { title: "Design the checkout" }), task = own.task?.id ?? own.id ?? "";
    await a.portal.request(asha.account, "PATCH", `tasks/${task}`, { column: "doing" });
    const links = await a.collab.room("canvas-tasks");
    await links.update("canvas:seed:1", { kind: "task", shape: "seed:1", title: "Design the checkout", name: "Asha", state: "made", task });

    // biome-ignore lint/suspicious/noExplicitAny: the Portal's rows, read field by field
    const inbox = async (who: typeof asha) => ((await who.call("GET", `/portal/${who.account}/orgs/${who.context.org}/notifications`)) as any).notifications as { kind: string; body: string; messageId: string; conversationId: string; createdAt: number }[];
    const looks = async (who: typeof asha) => (await inbox(who)).filter((n) => n.kind === "message").sort((x, y) => x.createdAt - y.createdAt);

    // ---- Asha asks two people in one go, and the frame is ready to look at.
    const pa = await page(a); pages.push(pa);
    const pv = await page(v); pages.push(pv);
    await pa.stand("Ask for a look");
    const list = await until("the list of people", () => pa.dialogs().find((d) => d.textContent?.includes("Who should look") && d.textContent.includes("Chen")));
    expect(list.textContent).not.toContain("Vic");
    for (const box of list.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) if (/^(Ben|Chen)$/.test(box.closest("label")?.textContent?.trim() ?? "")) box.click();
    await pa.press("Ask 2 teammates", () => list);
    await until("the ask", () => pa.says() === "0 of 2 looked");
    const [first] = await until("Ben's inbox", async () => { const n = await looks(ben); return n.length ? n : null; });
    expect(first?.body).toBe(`Does “Checkout” on the Launch board look good? Asked: @{user:${ben.id}}, @{user:${chen.id}}. Reply “Looks good”, or say what needs changes.`);
    const [chens] = await until("Chen's inbox", async () => { const n = await looks(chen); return n.length ? n : null; });

    // ---- Vic sees who was asked, and is offered nothing.
    await until("Vic to see it", () => pv.says() === "0 of 2 looked");
    expect((await pv.card("Asked by Asha")).querySelectorAll("button")).toHaveLength(0);
    pv.shut();

    // ---- Ben comes from his inbox to the frame, with its card open, says what is wrong in a comment, and that it needs changes.
    const pb = await page(b, { chat: true, message: first?.messageId }); pages.push(pb);
    const bens = await until("the card for Ben", () => pb.dialogs().find((d) => d.getAttribute("aria-label")?.startsWith("Who looked at") && d.textContent?.includes("Ben (you)")));
    const comments = await b.collab.room("canvas-feedback");
    await comments.update("t:aaaaaaaaaaaaaaaa", { kind: "thread", frame: "seed:1", author: { id: ben.id, name: "Ben" }, text: "The total is missing\nPeople want it before they pay.", created: Date.now(), resolved: null });
    await pb.press("Needs changes…", () => bens);
    const field = await until("the line", () => bens.querySelector<HTMLInputElement>("form input"));
    field.value = "See my comment"; field.dispatchEvent(new Event("input", { bubbles: true }));
    await pb.press("Say it needs changes", () => bens);
    await until("Asha to see it", () => pa.says() === "Needs changes");
    const told = await until("Asha's inbox", async () => { const n = await looks(asha); return n.length ? n : null; });
    expect(told.map((n) => n.body)).toEqual([`@{user:${asha.id}} “Checkout” on the Launch board needs changes: See my comment`]);
    pb.shut();

    // ---- Chen answers from the inbox, in Mini's own words for it. That counts.
    const reply = (n: { conversationId: string; messageId: string } | undefined, body: string, who = chen) => who.call("POST", `/portal/${who.account}/orgs/${who.context.org}/conversations/${n?.conversationId}/messages`, { body: `@{user:${asha.id}} ${body}`, clientId: `inb-${Math.random()}`, replyTo: n?.messageId });
    await reply(chens, "Looks good.");
    const card = await pa.card("Asked by you");
    await until("Chen's answer", () => card.textContent?.includes("Both looked, 1 needs changes"));
    expect(card.textContent).toContain("See my comment");
    expect(card.textContent).toContain("1 comment is still open");

    // ---- Ben's comment becomes a task, once, and says so to everyone.
    await pa.press("1 comment is still open", () => card);
    await pa.press("Make a task…");
    const make = await until("the task", () => pa.dialogs().find((d) => d.textContent?.includes("From this comment")));
    expect([...make.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type=date]), textarea")].map((x) => x.value)).toEqual(["The total is missing", "People want it before they pay.\n\nFrom Ben’s comment on “Checkout”."]);
    await pa.press("Create task", () => make);
    await until("the thread to show it", () => pa.root.querySelector(".fb-task")?.textContent?.includes("To do"));
    const fix = (await board()).find((x) => x.title === "The total is missing");
    expect(await board()).toHaveLength(2);
    expect(pa.root.textContent).not.toContain("Make a task…");

    // ---- Somebody finishes it: resolving is what is left, for a person to press.
    await b.portal.request(ben.account, "PATCH", `tasks/${fix?.id}`, { column: "done" });
    await wait(3100);
    window.dispatchEvent(new Event("focus"));
    await until("Task done", () => pa.root.querySelector(".fb-task")?.textContent?.includes("Task done"));
    await pa.press("Resolve");
    await until("the comment is closed", () => pa.text().includes("Resolved by you"));

    // ---- The frame changes: what they said was of the version before. Both are asked again, and only then told again.
    await shapes.update("seed:2", at({ parent: { id: "seed:1", pos: "V" }, x: 20, y: 40, w: 100, h: 60, text: "Pay 40 euros" }));
    const changed = await pa.card("Asked by you");
    await until("the earlier answers", () => changed.textContent?.includes("All answers are to an earlier version"));
    expect((await looks(ben)).length).toBe(1);
    await pa.press("Ask again", () => changed);
    await until("asked again", async () => (await looks(ben)).length === 2 && (await looks(chen)).length === 2);
    await until("Ben to be waited for", () => pb.says() === "Waiting for your look");
    pa.shut();

    // ---- Both say it looks good, one here and one from the inbox. Ben said so from his inbox first, thought again, and took that back:
    // nothing he said is left, also not what he wrote before.
    await reply((await looks(ben)).at(-1), "Looks good", ben);
    const second = await pb.card("Ben (you)");
    await until("Ben's reply", () => second.textContent?.includes("1 of 2 looked"));
    await pb.press("Needs changes…", () => second);
    await pb.press("Say it needs changes", () => second);
    await until("Asha to see that", () => pa.says() === "Needs changes");
    await pb.press("Take back", () => second);
    await until("nothing of Ben's", () => pa.says() === "Changed since they looked" && second.textContent?.includes("1 of 2 looked at an earlier version"));
    await pb.press("Looks good", () => second);
    await reply((await looks(chen)).at(-1), "Looks good");
    await until("everyone", () => pa.says() === "Looks good to all");
    expect((await looks(ben)).length).toBe(2);
    pb.shut();

    // ---- It changes once more, and Ben is the one who asks again. It stays Asha's round, with Ben in it; only Chen is called.
    const ashas = (await looks(asha)).length;
    await shapes.update("seed:2", at({ parent: { id: "seed:1", pos: "V" }, x: 20, y: 40, w: 100, h: 60, text: "Pay 41 euros" }));
    const third = await pb.card("Ben (you)");
    await pb.press("Ask again", () => third);
    await until("Chen to be asked", async () => (await looks(chen)).length === 3);
    const both = await pa.card("Asked by you and Ben");
    expect(both.textContent).toContain("All answers are to an earlier version");
    expect([(await looks(ben)).length, (await looks(asha)).length]).toEqual([2, ashas]);
    pa.shut();
    const again = await pb.card("Ben (you)");
    await pb.press("Looks good", () => again);
    await until("Asha to hear it", async () => (await looks(asha)).length === ashas + 1);
    await reply((await looks(chen)).at(-1), "Looks good");
    await until("everyone again", () => pa.says() === "Looks good to all");
    pb.shut();

    // ---- Agreed, and its own task is offered its next step for one press.
    const last = await pa.card("Asked by you");
    await pa.press("Mark as agreed", () => last);
    await until("agreed", () => pv.says() === "Agreed");
    await until("the offer", () => pa.toast().includes("Its task “Design the checkout” is in"));
    expect((await board()).find((x) => x.id === task)?.column).toBe("doing");
    const button = await until("the step", () => [...pa.root.querySelectorAll<HTMLButtonElement>(".mini-toast button")].find((x) => x.textContent?.startsWith("Move it to")));
    button.click();
    await until("the task to move", async () => (await board()).find((x) => x.id === task)?.column !== "doing");
    await until("the notice", () => pa.toast().includes("moved to"));
    await pa.press("Undo");
    await until("the way back", async () => (await board()).find((x) => x.id === task)?.column === "doing");
    for (const r of [shapes, links, comments]) r.close();
  } finally { for (const p of pages.splice(0)) p.leave(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 180_000);
