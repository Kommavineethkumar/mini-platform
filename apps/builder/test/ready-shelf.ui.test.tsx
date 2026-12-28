// @vitest-environment happy-dom
// The list of all ready-made apps (docs/design/builder-ready.md): found by search and group, one app's own page with one next step,
// with and without a model, and what Mini's launcher offers.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appOfTheDay, TOOLS } from "../src/core/ready/tools";
import { readyParam } from "../src/core/handoff";
import { findReady, READY, READY_GROUPS } from "../src/core/ready";
import { ownEntry, type StarterRow } from "../src/core/starters";
import { checkLauncherScreen, type LauncherAnswer } from "@mini/types/launcher";
import { makeScreen, readyFound } from "../src/core/ready/launcher";
import { ReadyShelf, type ReadyShelfProps } from "../src/ui/ReadyShelf";
import { pictureTaker } from "../src/ui/readyPictures";
import { drawFrame, leavesFramesBlank } from "../src/ui/repaint";
import { StartScreen, type StartScreenProps } from "../src/ui/StartScreen";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 900 });
});
afterEach(() => { render(null, root); root.remove(); });

const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => { const b = button(name); if (!b) throw new Error(`No "${name}" button`); await act(async () => { b.click(); }); };
const cards = () => [...document.querySelectorAll<HTMLButtonElement>(".bd-shelf-card")];
const names = () => cards().map((c) => c.querySelector(".bd-shelf-name")?.textContent);
const type = (words: string) => act(async () => { const i = document.querySelector('[aria-label="Search ready-made apps"]') as HTMLInputElement; i.value = words; i.dispatchEvent(new Event("input", { bubbles: true })); });
const pressEscape = () => act(async () => { (document.querySelector(".mini-dialog") as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const show = async (over: Partial<ReadyShelfProps> = {}) => {
  const props: ReadyShelfProps = { theme: "light", onUse: vi.fn(async () => {}), onDescribe: vi.fn(), onClose: vi.fn(), ...over };
  await act(async () => { render(h(ReadyShelf, props), root); });
  return props;
};

describe("finding a ready-made app", () => {
  it("has a few apps in every group, each with a group and words of its own", () => {
    for (const g of READY_GROUPS) expect(READY.filter((r) => r.group === g).length, g).toBeGreaterThanOrEqual(2);
    expect(new Set(READY.map((r) => r.id)).size).toBe(READY.length);
    for (const r of READY) expect(r.find.length, r.id).toBeGreaterThan(10);
  });
  it.each([["stock list", "stock"], ["wedding", "guests"], ["an app for my plants", "plants"], ["volunteers", "rota"], ["okr", "goals"], ["holidays", "leave"], ["invoice", "invoice"], ["timesheet", "hours"], ["Inventory", "stock"], ["deliv", "orders"]])("%s finds %s first", (typed, id) => {
    expect(findReady(typed)[0]?.id).toBe(id);
  });
  it("finds nothing for words no app has, and all of them for none", () => {
    expect(findReady("zebra")).toEqual([]);
    expect(findReady("stock zebra")).toEqual([]);
    expect(findReady("  ")).toHaveLength(READY.length);
  });
});

describe("the list", () => {
  it("shows all of them under their groups, and a search as one list", async () => {
    await show();
    expect(cards()).toHaveLength(READY.length);
    expect([...document.querySelectorAll(".bd-shelf-group")].map((g) => g.textContent)).toEqual([...READY_GROUPS]);
    expect(document.querySelectorAll('.bd-shelf-card[tabindex="0"]')).toHaveLength(1);
    await type("stock list");
    expect(names()).toEqual(["Shop stock", "Branch stock"]);
    await type("");
    await click("Learning");
    expect(names()).toEqual(READY.filter((r) => r.group === "Learning").map((r) => r.name));
  });
  it("opens one app with one main button, and Escape goes one step back at a time", async () => {
    const props = await show();
    await act(async () => { cards()[0].click(); });
    const app = READY.find((r) => r.name === "Project tracker");
    expect([...document.querySelectorAll(".bd-ready-has li")].map((l) => l.textContent)).toEqual([...(app?.has ?? [])]);
    expect(document.querySelectorAll(".bd-shelf .btn.pri, .bd-shelf .btn.primary")).toHaveLength(1);
    expect(document.activeElement).toBe(button("Use this app"));
    await pressEscape();
    expect(props.onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(cards()[0]);
    await type("stock");
    await pressEscape();
    expect(cards()).toHaveLength(READY.length);
    await pressEscape();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
  it("uses the app, or puts its words in the box", async () => {
    const props = await show({ at: "stock" });
    await click("Describe my own version");
    expect(props.onDescribe).toHaveBeenCalledWith(READY.find((r) => r.id === "stock")?.text);
    await click("Use this app");
    expect(props.onUse).toHaveBeenCalledWith("stock");
    expect(props.onClose).toHaveBeenCalled();
  });
  it("offers to describe what it does not have, but only with a model", async () => {
    const props = await show();
    await type("zebra care");
    expect(document.body.textContent).toContain("No ready-made app fits “zebra care”.");
    await click("Describe it instead");
    expect(props.onDescribe).toHaveBeenCalledWith("zebra care");
    render(null, root);
    await act(async () => { render(h(ReadyShelf, { theme: "light", onUse: vi.fn(async () => {}), onClose: vi.fn() }), root); });
    await type("zebra care");
    expect(button("Describe it instead")).toBeUndefined();
    await click("Show all");
    await act(async () => { cards()[0].click(); });
    expect(button("Describe my own version")).toBeUndefined();
  });
  it("shows the app itself to try, and takes the choices that were made along", async () => {
    const props = await show({ at: "stock" });
    const until = async (there: () => unknown) => { for (let i = 0; i < 200 && !there(); i++) await act(async () => { await new Promise((ok) => setTimeout(ok, 20)); }); };
    const frame = () => document.querySelector<HTMLIFrameElement>(".bd-try iframe");
    await until(frame);
    expect(frame()?.title).toBe("Shop stock, to try");
    expect(frame()?.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-modals");
    const name = [...document.querySelectorAll<HTMLInputElement>(".bd-own input")][0];
    await act(async () => { name.value = "Our shelves"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Teal");
    const doc = () => frame()?.getAttribute("srcdoc") ?? "";
    await until(() => doc().includes("<h1>Our shelves</h1>"));
    expect(doc()).toContain("<h1>Our shelves</h1>");
    expect(doc()).toContain("#0d7c74");
    // Back to the list and in again: still there.
    await click("All ready-made apps");
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-app="stock"]')?.click(); });
    await until(frame);
    await click("Use this app");
    expect(props.onUse).toHaveBeenCalledWith("stock", { name: "Our shelves", accent: "#0d7c74" });
  });
  it("shows one large at the top, another each day, and others of its group under an open app", async () => {
    expect(TOOLS).toContain(appOfTheDay());
    const days = Array.from({ length: TOOLS.length }, (_, i) => appOfTheDay(new Date(2026, 0, 1 + i, 9)).id);
    expect(new Set(days).size).toBe(TOOLS.length);
    expect(appOfTheDay(new Date(2026, 0, 1, 0, 1))).toBe(appOfTheDay(new Date(2026, 0, 1, 23, 59)));
    await show();
    expect(document.querySelector(".bd-shelf-day h3")?.textContent).toBe(appOfTheDay().name);
    await type("stock");
    expect(document.querySelector(".bd-shelf-day")).toBeNull();
    await type("");
    await click(`Try ${appOfTheDay().name}`);
    expect(document.querySelector(".mini-dialog")?.textContent).toContain(appOfTheDay().has[2]);
    const others = names();
    expect(others.length).toBeGreaterThan(1);
    expect(others).not.toContain(appOfTheDay().name);
    await act(async () => { cards()[0].click(); });
    expect(names()).not.toContain(others[0]);
    expect(document.activeElement).toBe(button("Use this app"));
  });
  it("can be tried as on a phone", async () => {
    await show({ at: "stock" });
    for (let i = 0; i < 200 && !document.querySelector(".bd-try iframe"); i++) await act(async () => { await new Promise((ok) => setTimeout(ok, 20)); });
    const frame = () => document.querySelector<HTMLIFrameElement>(".bd-try iframe"), doc = frame()?.getAttribute("srcdoc");
    expect(frame()?.style.width).toBe("760px");
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('.bd-try-under [role="radio"]')].find((b) => b.textContent === "Phone")?.click(); });
    expect(frame()?.style.width).toBe("390px");
    expect(frame()?.getAttribute("srcdoc")).toBe(doc);
  });
  it("says why a choice cannot be made, and does not go on with it", async () => {
    const props = await show({ at: "shopping" });
    const until = async (there: () => unknown) => { for (let i = 0; i < 200 && !there(); i++) await act(async () => { await new Promise((ok) => setTimeout(ok, 20)); }); };
    const words = () => [...document.querySelectorAll<HTMLInputElement>(".bd-own-words input")];
    await until(() => words().length);
    const same = words()[1].value;
    await act(async () => { words()[0].value = same; words()[0].dispatchEvent(new Event("input", { bubbles: true })); });
    await until(() => document.querySelector(".bd-own-wrong")?.textContent);
    expect(document.querySelector(".bd-own-wrong")?.textContent).toBe("Two of its words are the same.");
    await click("Use this app");
    expect(props.onUse).not.toHaveBeenCalled();
    await click("Undo my choices");
    await until(() => !document.querySelector(".bd-own-wrong")?.textContent);
    await click("Use this app");
    expect(props.onUse).toHaveBeenCalledWith("shopping");
  });
  it("an app that is not here any more opens all of them", async () => {
    await show({ at: "gone" });
    expect(cards()).toHaveLength(READY.length);
  });
});

describe("on Start", () => {
  const start = async (over: Partial<StartScreenProps> = {}) => {
    const props: StartScreenProps = { model: { access: "ready", model: "Qwen" }, onSend: vi.fn(), onContinue: vi.fn(), onUseReady: vi.fn(async () => {}), ...over };
    await act(async () => { render(h(StartScreen, props), root); });
    return props;
  };
  const opened = async () => { for (let i = 0; i < 200 && !document.querySelector(".bd-shelf"); i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
  it("See all opens the list, with a model and without; describing fills the box", async () => {
    await start();
    await click("See all ready-made apps");
    await opened();
    await type("stock");
    await act(async () => { cards()[0].click(); });
    await click("Describe my own version");
    expect((root.querySelector('textarea[aria-label="Describe your app"]') as HTMLTextAreaElement).value).toBe(READY.find((r) => r.id === "stock")?.text);
    await start({ model: { access: "none" } });
    expect(button("See all ready-made apps")).toBeTruthy();
  });
  it("opens on the app Mini's launcher asked for", async () => {
    await start({ shelf: { key: 1, id: "stock" } });
    await opened();
    expect(document.querySelector(".mini-dialog")?.textContent).toContain("Shop stock");
    expect(button("Use this app")).toBeTruthy();
  });
  it("is not there where Builder cannot open one", async () => {
    await start({ onUseReady: undefined, shelf: { key: 1 } });
    expect(button("See all ready-made apps")).toBeUndefined();
    expect(document.querySelector(".bd-shelf")).toBeNull();
  });
});

describe("Make an app in the launcher", () => {
  const items = (a: ReturnType<typeof makeScreen>) => ("items" in a ? a.items : []);
  const titles = (a: ReturnType<typeof makeScreen>) => items(a).map((i) => i.title);
  it("offers to describe one first, then every ready-made app", () => {
    expect(titles(makeScreen())).toEqual(["Describe your own app", ...READY.map((r) => r.name)]);
    expect(titles(makeScreen({ query: "stock list" }))).toEqual(["Shop stock", "Branch stock"]);
  });
  it("puts what fits after the person's own apps in Mini's results, with the words typed", () => {
    const mine: LauncherAnswer = { screen: "list", items: [{ id: "a", title: "Stock of the shed" }] };
    expect(titles(readyFound(mine, "stock list"))).toEqual(["Stock of the shed", "Shop stock", "Branch stock"]);
    expect(items(readyFound(mine, "stock list"))[1].keywords).toEqual(["stock", "list"]);
    expect(readyFound(mine, " ")).toBe(mine);
    expect(readyFound(mine)).toBe(mine);
    expect(items(readyFound(mine, "work"))).toHaveLength(4);
  });
  const pantry: StarterRow = { id: "a1b2-c3_d", name: "Pantry", about: "Food for the scout camp", icon: "tag", has: ["Keeps [things](https://example.com)"], at: 1766700000000 };
  it("lists the person's own starters after describing one, and finds them by their words", () => {
    const screen = makeScreen({}, [pantry]), own = items(screen)[1];
    expect(titles(screen)).toEqual(["Describe your own app", "Pantry", ...READY.map((r) => r.name)]);
    expect(checkLauncherScreen(screen)).toBeNull();
    expect(own).toMatchObject({ subtitle: "Food for the scout camp", icon: "window", detail: { text: "Keeps [things](https://example.com)" } });
    expect(own.detail?.markdown).toBeUndefined();
    expect(titles(makeScreen({ query: "scout" }, [pantry]))).toEqual(["Pantry", "Helpers"]);
    expect(items(makeScreen({}, [{ ...pantry, about: "" }]))[1].subtitle).toBe("Your starter");
  });
  it("puts their own starters before the ready-made ones in Mini's results, three in all", () => {
    const none: LauncherAnswer = { screen: "list", items: [] };
    expect(titles(readyFound(none, "stock", [{ ...pantry, about: "Stock at home" }]))).toEqual(["Pantry", "Shop stock", "Branch stock"]);
    expect(items(readyFound(none, "work", [{ ...pantry, about: "For work" }]))).toHaveLength(3);
    expect(readyFound(none, "", [pantry])).toBe(none);
  });
  it("opens on a starter of the person's own by the id the list has for it, and by nothing like it", () => {
    const { id } = ownEntry(pantry);
    expect(items(makeScreen({}, [pantry]))[1].actions).toEqual([{ do: "open", title: "See this app", view: "main", params: { ready: id } }]);
    expect(readyParam({ ready: id })).toBe(id);
    expect(readyParam({ ready: ownEntry({ ...pantry, at: 0 }).id })).toBe("own:a1b2-c3_d:0");
    for (const odd of ["own:", "own:a", "own:a:", "own::1", "own:a:1:2", "own:a:x", "own:a:-1", "own:a:1.5", "own:a b:1", "own:../x:1", "own:a/b:1", "Own:a:1", " own:a:1", "own:a:1\n", `own:${"a".repeat(61)}:1`, "own:a:12345678901234567", "mine:a:1"]) {
      expect(readyParam({ ready: odd }), JSON.stringify(odd)).toBeNull();
    }
  });
  it("only ever opens a view: nothing is made from a press in passing", () => {
    for (const i of items(makeScreen({}, [pantry]))) for (const act of i.actions ?? []) expect(act.do).toBe("open");
    expect(readyParam({ ready: "stock" })).toBe("stock");
    expect(readyParam({ ready: true })).toBe(true);
    for (const odd of [null, {}, { ready: 3 }, { ready: "../x" }, { ready: "" }, { ready: { id: "stock" } }]) expect(readyParam(odd)).toBeNull();
  });
});

describe("pictures", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  it("takes one at a time, leaves out what went out of sight, and goes on after one that fails", async () => {
    const asked: string[] = []; const answer: ((doc: string | null) => void)[] = []; const taken = vi.fn();
    const t = pictureTaker(taken, (id) => { asked.push(id); return new Promise((ok) => { answer.push(ok); }); });
    t.want("a1", "light"); t.want("b1", "light"); t.want("c1", "light"); t.leave("b1");
    expect(asked).toEqual(["a1"]);
    answer[0](null); await settle();
    expect(asked).toEqual(["a1", "c1"]);
    answer[1]("<p>"); await settle();
    expect(taken).toHaveBeenCalledTimes(1);
    t.want("c1", "light"); await settle();
    expect(asked).toHaveLength(2);
    t.want("d1", "light"); t.want("e1", "light"); t.stop(); answer[2]("<p>"); await settle();
    expect(asked).toEqual(["a1", "c1", "d1"]);
  });
});

describe("a frame that WebKitGTK left blank", () => {
  const GTK = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
  it("is only for Mini on Linux", () => {
    expect(leavesFramesBlank({ platform: "Linux x86_64", userAgent: GTK })).toBe(true);
    expect(leavesFramesBlank({ platform: "Linux x86_64", userAgent: `${GTK} Chrome/140` })).toBe(false);
    expect(leavesFramesBlank({ platform: "MacIntel", userAgent: GTK.replace("X11; Linux x86_64", "Macintosh; Intel Mac OS X 10_15_7") })).toBe(false);
    expect(leavesFramesBlank({ platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140 Safari/537.36" })).toBe(false);
  });
  it("is drawn with another opacity for a moment, and left as it was", async () => {
    vi.useFakeTimers();
    try {
      const frame = document.createElement("iframe"); root.append(frame);
      drawFrame(frame, false);
      await vi.advanceTimersByTimeAsync(1);
      expect(frame.style.opacity).toBe("");
      drawFrame(frame, true);
      await vi.advanceTimersByTimeAsync(1);
      expect(frame.style.opacity).toBe("0.999");
      await vi.advanceTimersByTimeAsync(3000);
      expect(frame.style.opacity).toBe("");
      drawFrame(frame, true); frame.remove();
      await vi.advanceTimersByTimeAsync(3000);
      expect(frame.style.opacity).toBe("");
      drawFrame(null, true);
    } finally { vi.useRealTimers(); }
  });
});

describe("sharing a starter of one's own", () => {
  it("says what goes along, and sends it only on Share starter", async () => {
    const row: StarterRow = { id: "s1", name: "Client list", about: "For each country", icon: "list", has: ["Keeps clients"], at: 1 };
    const kept = { html: "<!doctype html><html><head><title>Client list</title></head><body><h1>Client list</h1></body></html>", header: { name: "Client list", description: "", icon: "list", permissions: [] }, plan: "" };
    const publish = vi.fn(async () => ({}) as never), no = async () => { throw new Error("no"); };
    await show({
      at: ownEntry(row).id, own: { rows: [row], read: async () => kept, say: no, remove: no },
      team: { orgLabel: "Acme", rows: [], canPublish: true, read: no, publish, say: no, remove: no },
    });
    await click("Share with Acme…");
    expect(document.body.textContent).toContain("Words and examples written into the app itself go along, so check them first.");
    expect(publish).not.toHaveBeenCalled();
    await click("Share starter");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(publish).toHaveBeenCalledWith(kept, { name: "Client list", about: "For each country" });
    expect(document.body.textContent).toContain("Shared Client list with Acme.");
  });
});
