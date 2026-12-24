// @vitest-environment happy-dom
// What the person gives a card, and the paper beside it (useRun.tsx), with the Agent stood in for.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatBoard } from "../src/chatBoard";
import type { LiveFilm } from "../src/film";
import type { RunNow } from "../src/run";
import { CANCEL, commandIn, GET, PAUSE, STEER, useRun, type RunHost, type RunView } from "../src/useRun";

const film = (now: RunNow | undefined, more: Partial<LiveFilm> = {}): LiveFilm => ({
  task: "run_1", title: "Move orders", active: true, scenes: [], said: [], frame: "f" as never, shapes: { reader: "s:1", orders: "s:2" },
  ...(now ? { now: { at: 10, now } } : {}), ...more,
});
let stage: HTMLElement, root: HTMLElement, view: RunView, calls: [string, Record<string, unknown>][], answer: (action: string) => unknown, ids: number, reviewed: string[], chats: string[], away: number;
const answers = vi.fn(async (_id: string, _r: unknown): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }));
const CHAT = "conv_44444444-aaaa-4bbb-8ccc-000000000004";
const host = (o: Partial<RunHost> = {}): RunHost => ({
  film: film({ state: "working" }), board: chatBoard(CHAT), blocked: false, stage: { current: stage }, vp: { x: 0, y: 0, zoom: 1 }, picked: null,
  bounds: (id) => (id === "s:1" ? { x: 100, y: 100, w: 200, h: 100 } : { x: 400, y: 100, w: 200, h: 100 }) as never, title: (id) => (id === "s:1" ? "Reader" : "Orders"),
  call: async (a, i) => { calls.push([a, i as Record<string, unknown>]); return answer(a); },
  shell: { answer: answers, review: (id) => { reviewed.push(id); } }, openChat: (id) => { chats.push(id); }, leave: () => { away++; }, newId: () => `b.${++ids}`, path: () => undefined, now: () => 100, ...o,
});
function Probe(p: { host: RunHost }) { view = useRun(p.host); return <>{view.layer}<div id="tools">{view.tools}</div></>; }
const show = async (h: RunHost) => { await act(async () => { render(<Probe host={h} />, root); }); };
const $ = (q: string) => root.querySelector<HTMLElement>(q);
const press = async (el: HTMLElement | null) => { await act(async () => { el?.click(); }); };
const drop = async (at: { x: number; y: number }, data: Record<string, string>, files: File[] = []) => {
  const e = new Event("drop", { bubbles: true, cancelable: true });
  Object.assign(e, { clientX: at.x, clientY: at.y, dataTransfer: { types: [...Object.keys(data), ...(files.length ? ["Files"] : [])], files, getData: (t: string) => data[t] ?? "" } });
  await act(async () => { stage.dispatchEvent(e); await new Promise((r) => setTimeout(r, 5)); });
  return e;
};
const steers = () => calls.filter(([a]) => a === STEER).map(([, i]) => i);

beforeEach(() => {
  // This DOM decodes no pictures: they go as they are, as in a browser that cannot draw them.
  vi.stubGlobal("createImageBitmap", undefined);
  calls = []; ids = 0; reviewed = []; chats = []; away = 0; answers.mockClear();
  answer = (a) => (a === STEER ? { steered: true } : {});
  stage = document.createElement("div"); root = document.createElement("div");
  stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  document.body.append(stage, root);
});
afterEach(async () => { await act(async () => { render(null, root); }); stage.remove(); root.remove(); });

describe("paper beside a card", () => {
  it("waits, and is marked once the run has taken it", async () => {
    await show(host());
    await act(async () => { view.noted("b.7", "reader", "Use 4 instead"); });
    expect($(".run-note")?.textContent).toBe("Use 4 insteadTakes it at the next step");
    await show(host({ film: film({ state: "working", taken: ["b.7"] }) }));
    expect($(".run-note")?.textContent).toBe("Use 4 insteadTaken");
    expect($(".run-note")?.style.left).toBe("300px");
    expect($(".run-note")?.style.translate).toBe("-126px -12px");
  });
  it("another task's paper goes with it", async () => {
    await show(host());
    await act(async () => { view.noted("b.7", "reader", "Use 4"); });
    await show(host({ film: film({ state: "working" }, { task: "run_2" }) }));
    expect($(".run-note")).toBeNull();
  });
});

describe("given to a card", () => {
  it("a text file dropped on a card goes to the run as a file, about that card", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [new File(["id,price\n1,20"], "prices.csv")]);
    expect(steers()).toEqual([{ task: "run_1", id: "b.1", text: 'To the board, about "Reader" (reader): Use the file given on the board.', file: { name: "prices.csv", text: "id,price\n1,20" } }]);
    expect($(".run-note[data-file]")?.textContent).toContain("Reads it at the next step");
  });
  it("a link, and one that is not for the web", async () => {
    await show(host());
    await drop({ x: 450, y: 150 }, { "text/uri-list": "https://example.com/docs", "text/plain": "https://example.com/docs" });
    expect(steers()[0]).toMatchObject({ text: 'To the board, about "Orders" (orders): Use the link given on the board.', file: { name: "Link", text: "https://example.com/docs" } });
    await drop({ x: 450, y: 150 }, { "text/uri-list": "file:///etc/passwd", "text/plain": "file:///etc/passwd" });
    expect(steers()[1]).toMatchObject({ file: { text: "file:///etc/passwd" } }); // only words, and never opened
  });
  it("beside every card, it goes to the whole task, and says so", async () => {
    await show(host());
    await drop({ x: 5, y: 5 }, {}, [new File(["a"], "a.txt")]);
    expect(steers()[0].text).toBe('To the board: Use the file given on the board.');
    expect($(".run-note")).toBeNull();
    expect(view.line?.text).toBe("I'll read a.txt at my next step.");
  });
  it("says when there were more files than it takes at once", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, Array.from({ length: 7 }, (_, i) => new File(["a"], `${i}.txt`)));
    expect(steers()).toHaveLength(5);
    expect(view.line?.text).toBe("I take five files at a time. Give me the other 2 next.");
  });
  it("leaves a drop in a box to type in alone", async () => {
    await show(host());
    const box = document.createElement("input"); stage.append(box);
    const e = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(e, { clientX: 150, clientY: 150, dataTransfer: { types: ["text/plain"], files: [], getData: () => "x" } });
    await act(async () => { box.dispatchEvent(e); });
    expect(e.defaultPrevented).toBe(false);
    expect(steers()).toEqual([]);
  });
  const png = (name = "table.png", bytes = [0x89, 0x50, 0x4e, 0x47]) => new File([new Uint8Array(bytes)], name, { type: "image/png" });
  const PNG = "iVBORw==";
  it("a picture goes as a picture, and stands on the card as a photo until the agent has seen it", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [png()]);
    expect(steers()).toEqual([{ task: "run_1", id: "b.1", text: 'To the board, about "Reader" (reader): Look at the picture given on the board.', picture: { name: "table.png", type: "image/png", data: PNG } }]);
    expect($(".run-note[data-picture] img")?.getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    expect($(".run-note")?.textContent).toBe("table.pngLooks at it at the next step");
    await show(host({ film: film({ state: "working", taken: ["b.1"] }) }));
    expect($(".run-note")?.textContent).toBe("table.pngSeen");
  });
  it("beside every card it is for the whole task", async () => {
    await show(host());
    await drop({ x: 5, y: 5 }, {}, [png()]);
    expect(steers()[0].text).toBe("To the board: Look at the picture given on the board.");
    expect(view.line?.text).toBe("I'll look at table.png at my next step.");
  });
  it("a model that cannot look: nothing more is taken, and the photo it was given says so", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [png()]);
    await show(host({ film: film({ state: "working", taken: ["b.1"], unseen: ["b.1"], noPictures: true }) }));
    expect($(".run-note")?.textContent).toBe("table.pngIt can't look at pictures");
    expect(view.line?.text).toContain("Tell me what it shows");
    await drop({ x: 150, y: 150 }, {}, [png("b.png")]);
    expect(steers()).toHaveLength(1);
  });
  it("one picture it could not open: that photo says so, one it has seen does not, and the next is taken", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [png("a.png"), png("b.png")]);
    await show(host({ film: film({ state: "working", taken: ["b.1", "b.2"], unseen: ["b.2"] }) }));
    expect([...document.querySelectorAll(".run-note")].map((x) => x.textContent)).toEqual(["a.pngSeen", "b.pngIt couldn't open it"]);
    expect(view.line?.text).toContain("I couldn't open b.png");
    await drop({ x: 150, y: 150 }, {}, [png("c.png")]);
    expect(steers()).toHaveLength(3);
  });
  it("says the same when the Agent only knows it once it is asked", async () => {
    answer = () => ({ steered: false, reason: "no_pictures" });
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [png()]);
    expect(view.line?.text).toContain("can't look at pictures");
    expect($(".run-note")).toBeNull();
  });
  it("one that is too big or cannot be opened here is refused in words, and nothing is sent", async () => {
    await show(host());
    await drop({ x: 150, y: 150 }, {}, [png("big.png", Array(900_001).fill(1))]);
    expect(view.line?.text).toContain("big.png is too big");
    await drop({ x: 150, y: 150 }, {}, [new File([new Uint8Array([1])], "phone.heic")]);
    expect(view.line?.text).toContain("Save it as a JPEG");
    await drop({ x: 150, y: 150 }, {}, [new File([new Uint8Array([0x89, 0xff, 0xfe])], "a.bin")]);
    expect(view.line?.text).toContain("isn't a text file");
    expect(steers()).toEqual([]);
  });
  const paste = async (target: EventTarget, files: File[], text = "") => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(e, { clipboardData: { files, getData: (t: string) => (t === "text/plain" ? text : "") } });
    await act(async () => { target.dispatchEvent(e); await new Promise((r) => setTimeout(r, 5)); });
    return e;
  };
  it("a pasted screenshot goes to the picked card; copied words with a picture of them, and a paste into another box, do not", async () => {
    await show(host({ picked: "s:2" as never }));
    expect((await paste(document.body, [png("image.png")])).defaultPrevented).toBe(true);
    expect(steers()[0]).toMatchObject({ text: 'To the board, about "Orders" (orders): Look at the picture given on the board.', picture: { name: "image.png" } });
    expect($(".run-note")?.textContent).toContain("Pasted picture");
    expect((await paste(document.body, [png()], "id 1")).defaultPrevented).toBe(false);
    expect((await paste(document.body, [png("photo.png")], "/Users/me/photo.png")).defaultPrevented).toBe(true);
    expect(steers().at(-1)).toMatchObject({ picture: { name: "photo.png" } });
    const box = document.createElement("input"); stage.append(box);
    expect((await paste(box, [png()])).defaultPrevented).toBe(false);
    const pill = document.createElement("div"); pill.className = "board-dock"; pill.append(box); stage.append(pill);
    expect((await paste(box, [png()])).defaultPrevented).toBe(true);
    expect(steers()).toHaveLength(3);
    await show(host({ film: film({ state: "done" }) }));
    expect((await paste(document.body, [png()])).defaultPrevented).toBe(false);
  });
  it("after the run has ended, nothing is taken from a drop", async () => {
    await show(host({ film: film({ state: "done" }) }));
    expect((await drop({ x: 150, y: 150 }, { "text/plain": "x" })).defaultPrevented).toBe(false);
    expect(steers()).toEqual([]);
  });
  it("says so when the run had ended before the file reached it", async () => {
    answer = () => ({ steered: false });
    await show(host());
    await drop({ x: 150, y: 150 }, { "text/plain": "Mind the empty dates" });
    expect(view.line?.text).toContain("already finished");
    expect($(".run-note")).toBeNull();
  });
});

describe("a helper asks", () => {
  const asks = (more = {}) => film({ state: "asking", ask: { request: "r7", prompt: "Which shop first?", choices: [{ id: "a", label: "Pune" }] }, by: { id: "h1", title: "Reader", card: "reader" }, atOnce: 4, helpers: [{ id: "h1", card: "reader", title: "Reader", state: "asking" }], ...more } as RunNow);
  it("the board says who asks, with the helper's own face, and the answer goes to its request", async () => {
    await show(host({ film: asks() }));
    expect($(".run-who")?.textContent).toBe("Helper on Reader");
    expect($(".run-ask p")?.textContent).toBe("Which shop first?");
    expect($(".run-ask")?.getAttribute("aria-label")).toBe("Helper on Reader asks");
    expect($(".run-say")?.textContent).toBe("Helper on Reader: Which shop first?");
    expect($(".run-ask img")?.getAttribute("src")).toBe($(".tune-helper img")?.getAttribute("src"));
    expect($(".tune-says p")?.textContent).toBe("I need an answer from you");
    await press($(".run-key"));
    expect(answers).toHaveBeenCalledWith("r7", { choiceId: "a" });
    expect(view.line?.text).toBe("Got it. My helper goes on from there.");
  });
  it("put off, it comes back when its helper is pressed", async () => {
    await show(host({ film: asks() }));
    await press($('[aria-label="Answer later"]'));
    expect($(".run-ask")).toBeNull();
    await press($(".tune-helper button"));
    expect($(".run-ask")).not.toBeNull();
  });
  it("two at once: each can be put off or opened by itself, and what is half typed for one stays when the other comes", async () => {
    const q = (n: string) => ({ ask: { request: `r${n}`, prompt: `Question ${n}?`, choices: [], words: true }, by: { id: `h${n}`, title: `Helper ${n}` } });
    const helpers = ["1", "2"].map((n) => ({ id: `h${n}`, card: n === "1" ? "reader" : "orders", title: `No ${n}`, state: "asking" as const }));
    const p = () => $(".run-ask p")?.textContent, box = () => $(".run-ask input") as HTMLInputElement;
    await show(host({ film: asks({ ...q("2"), helpers }) }));
    await act(async () => { box().value = "Pune fi"; box().dispatchEvent(new Event("input", { bubbles: true })); });
    await show(host({ film: asks({ ...q("1"), also: [q("2")], helpers }) }));
    expect(p()).toBe("Question 2?");
    expect(box().value).toBe("Pune fi");
    await press($('[aria-label="Answer later"]'));
    expect(p()).toBe("Question 1?");
    expect(box().value).toBe("");
    await press($('[aria-label="Answer later"]'));
    expect($(".run-ask")).toBeNull();
    await press($('[aria-label="Helper on No 2: I need an answer from you"]'));
    expect(p()).toBe("Question 2?");
    expect(box().value).toBe("Pune fi");
    await act(async () => { ($(".run-ask form") as HTMLFormElement).requestSubmit(); });
    expect(answers).toHaveBeenCalledWith("r2", { text: "Pune fi" });
    expect($(".run-ask")).toBeNull();
  });
  it("one that is on no card, or on a card that has gone, and a bot, are named by what they do", async () => {
    for (const [by, who] of [[{ id: "s1", title: "Count the shops" }, "Helper: Count the shops"], [{ id: "h1", title: "Reader", card: "gone" }, "Helper: Reader"], [{ id: "s2", title: "Shop bot", bot: true }, "Shop bot"]] as const) {
      await show(host({ film: asks({ by, helpers: [] }) }));
      expect($(".run-who")?.textContent).toBe(who);
    }
  });
  it("an approval it needs is only opened", async () => {
    await show(host({ film: asks({ state: "approval", ask: undefined, review: { request: "r8", title: "Open the shop's site" } }) }));
    expect($(".run-ask")?.getAttribute("aria-label")).toBe("Helper on Reader needs your OK");
    await press($(".run-key"));
    expect(reviewed).toEqual(["r8"]);
  });
});

describe("who may run it", () => {
  it("nobody on a shared board, or while the board is not in view", async () => {
    for (const o of [{ board: null }, { blocked: true }]) {
      await show(host({ ...o, film: film({ state: "asking", ask: { request: "r", prompt: "Which?", choices: [{ id: "a", label: "A" }] } }) }));
      expect($(".run-ask")).toBeNull();
      expect($("#tools")?.childElementCount).toBe(0);
      expect(view.mood).toBe("work");
    }
    expect(calls).toEqual([]);
  });
  it("an approval is only opened, and never decided here", async () => {
    await show(host({ film: film({ state: "approval", review: { request: "req_9", title: "Switch the reports" } }) }));
    expect($(".run-ask")?.textContent).toContain("I need your OK: Switch the reports");
    await press($(".run-key"));
    expect(reviewed).toEqual(["req_9"]);
    expect(answers).not.toHaveBeenCalled();
  });
  it("an answer that Mini refuses stays open, with a way to Mini's own", async () => {
    answers.mockResolvedValueOnce({ ok: false, error: "This question has already been answered or has expired." });
    await show(host({ film: film({ state: "asking", ask: { request: "r1", prompt: "Which?", choices: [{ id: "a", label: "A" }] } }) }));
    await press($(".run-key"));
    expect($(".run-trouble")?.textContent).toContain("has expired");
    await press($(".run-trouble button"));
    expect(reviewed).toEqual(["r1"]);
  });
  it("several questions, and a wait that is not a question, are answered in the chat, beside the board", async () => {
    for (const now of [{ state: "asking", ask: { request: "r1", prompt: "Three things", choices: [], elsewhere: true } }, { state: "waiting" }] as RunNow[]) {
      chats = [];
      await show(host({ film: film(now) }));
      expect(view.mood).toBe("ask");
      expect([...root.querySelectorAll(".run-key")].map((k) => k.textContent)).toEqual(["Answer in the chat"]);
      await press($(".run-key"));
      expect(chats).toEqual([CHAT]);
    }
    expect(reviewed).toEqual([]);
  });
  it("gives the keyboard back to the board when the question goes", async () => {
    await show(host({ film: film({ state: "asking", ask: { request: "r1", prompt: "Which?", choices: [{ id: "a", label: "A" }] } }) }));
    $(".run-key")?.focus();
    await press($(".run-key"));
    expect(away).toBe(1);
    expect($(".run-say[role=status]")?.textContent).toBe("");
  });
  it("one press is one answer", async () => {
    let done: (v: { ok: true }) => void = () => {};
    answers.mockImplementationOnce(() => new Promise((r) => { done = r; }));
    await show(host({ film: film({ state: "asking", ask: { request: "r1", prompt: "Which?", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] } }) }));
    const [a, b] = [...root.querySelectorAll<HTMLElement>(".run-key")];
    await press(a); await press(b);
    expect(answers).toHaveBeenCalledTimes(1);
    await act(async () => { done({ ok: true }); });
    expect($(".run-ask")).toBeNull();
  });
});

describe("the run and the film", () => {
  it("a command names the run, and anything else is left to the film", () => {
    expect(["Pause the agent", "stop working.", "please stop the task", "Let it go on"].map(commandIn)).toEqual(["pause", "stop", "stop", "go"]);
    expect(["pause", "stop", "stop at 5 pm and tell me why", "play"].map(commandIn)).toEqual([null, null, null, null]);
  });
  it("words are the answer only in the question's own box: what is typed to the board never is", async () => {
    await show(host({ film: film({ state: "asking", ask: { request: "r1", prompt: "Which?", choices: [], words: true } }) }));
    for (const said of ["pause", "next", "what does B mean?", "Every ten minutes"]) expect(view.hear(said)).toBe(false);
    expect(answers).not.toHaveBeenCalled();
    const box = $(".run-ask input") as HTMLInputElement;
    await act(async () => { box.value = "Every ten minutes"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(answers).toHaveBeenCalledWith("r1", { text: "Every ten minutes" });
  });
  it("lets go of Pause when the pause was taken back before it took hold", async () => {
    await show(host());
    await press($('[aria-label="Pause the agent"]'));
    await press([...root.querySelectorAll<HTMLElement>("#tools button")].find((b) => b.textContent === "Go on") ?? null);
    expect($('[aria-label="Pause the agent"]')?.hasAttribute("disabled")).toBe(false);
  });
  it("says so when there is no run any more to pause or stop", async () => {
    answer = (a) => (a === CANCEL ? { cancelled: false, reason: "already_finished" } : { requested: false, paused: false });
    await show(host());
    for (const what of ["Pause the agent", "Stop the agent"]) {
      await press($(`[aria-label="${what}"]`));
      expect(view.line?.text).toBe("I'm not working on this any more. Tell me in the chat how to go on.");
      expect($(`[aria-label="${what}"]`)?.hasAttribute("disabled")).toBe(false);
    }
  });
  it("does not promise to wait for ever when it cannot", async () => {
    answer = (a) => (a === PAUSE ? { requested: true, headless: true } : {});
    await show(host());
    await press($('[aria-label="Pause the agent"]'));
    await show(host({ film: film({ state: "paused" }) }));
    expect(view.line?.text).toBe("I've paused. I can wait a few minutes, and then I stop.");
  });
  it("says that it is paused when the board opens, and once", async () => {
    await show(host({ film: film({ state: "paused" }) }));
    expect(view.line?.text).toContain("I've paused.");
    const { key } = view.line ?? {};
    await show(host({ film: film({ state: "paused" }), blocked: true }));
    await show(host({ film: film({ state: "paused" }) }));
    expect(view.line?.key).toBe(key);
  });
  it("asks the Agent once when the board is opened late, and goes by the newer word", async () => {
    answer = (a) => (a === GET ? { now: { state: "paused" } } : {});
    await show(host());
    expect(view.paused).toBe(true);
    expect(calls.filter(([a]) => a === GET)).toHaveLength(1);
    await show(host({ film: film({ state: "working" }, { now: { at: 200, now: { state: "working" } } }) }));
    expect(view.paused).toBe(false);
  });
  it("a pause that cannot be sent is taken back", async () => {
    answer = (a) => { if (a === PAUSE) throw new Error("gone"); return {}; };
    await show(host());
    await press($('[aria-label="Pause the agent"]'));
    expect(view.line?.text).toContain("couldn't reach the agent");
    expect($('[aria-label="Pause the agent"]')).not.toBeNull();
    expect(calls.some(([a]) => a === CANCEL)).toBe(false);
  });
});
