// @vitest-environment happy-dom
// Finishing in this block, one page at a time: what is offered while people focus together, the question at the end, and the one line.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";
import { team } from "./teamRoom";

vi.mock("@mini/sdk", async () => {
  const { host } = await import("./labHost"), { team } = await import("./teamRoom");
  return { mini: Object.assign(host.mini, { collab: team.collab }) };
});
const { App } = await import("../src/App");
const { timeOfDay } = await import("../src/BarDryRun");

const WS = "acc/ws", KEY = "w:acc/org/ws", MIN = 60_000, HOUR = 60 * MIN;
const NOW = new Date(2026, 5, 3, 14, 0, 20).getTime(), END = NOW - 20_000 + 25 * MIN, BLOCK = String(END / MIN);
const plain = (s: string | null | undefined) => s?.replace(/[\u00a0\u202f]/g, " ");
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async (into = root) => { await act(async () => { render(<App />, into); }); await flush(); };
const part = (from: Element = root) => from.querySelector<HTMLElement>(".in-block");
const text = (from: Element = root) => plain(part(from)?.textContent) ?? "";
const button = (words: string, from: Element | null = part()) => [...from?.querySelectorAll<HTMLButtonElement>("button") ?? []].find((b) => b.textContent?.trim() === words);
const press = async (b: HTMLElement | null | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const lines = (from: Element = root) => [...from.querySelectorAll(".in-block li")].map((l) => `${plain(l.querySelector(".in-block-who")?.textContent)}: ${[...l.querySelectorAll(".in-block-what > p")].map((p) => plain(p.textContent)).join(" | ")}`);
const field = () => { const f = root.querySelector<HTMLInputElement>(".in-block .note-field input"); if (!f) throw new Error("No field"); return f; };
const put = async (f: HTMLInputElement | null, v: string) => { if (!f) throw new Error("No field"); await act(async () => { f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const key = async (k: string, on: Element) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const pass = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };
const entries = () => team.entries(KEY, "focus-promises");
const session = () => host.store(WS).get("focus.session") as { title: string; status: string; startedAt: string };
const said = () => part()?.querySelector("[role=status]")?.textContent;
const intention = () => root.querySelector<HTMLInputElement>(".setup .intention input");
const asha = (o: { until?: number; id?: string; name?: string } = {}) => act(async () => { team.put(o.id ?? "u2", { name: o.name ?? "Asha", until: o.until ?? END + 5_000, from: "x1" }); });
const promise = (...a: Parameters<typeof team.promise>) => act(async () => { team.promise(...a); });
const join = async (title = "") => { if (title) await put(intention(), title); await press(button("Join", root.querySelector(".in-focus"))); };
/** Runs from the menu bar, or from another window. */
const outside = async (name: string, input = {}) => { await act(async () => { await host.mini.call(`focus.session.${name}.v1`, input); }); await flush(); };

beforeEach(() => {
  host.reset(); team.reset();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("a personal workspace, and a block of one's own alone, show nothing of it", async () => {
  await mount();
  await press(root.querySelector<HTMLElement>(".cta"));
  expect(session().status).toBe("active");
  expect(part()).toBeNull();
  await outside("complete");
  expect(part()).toBeNull();
  expect(host.store(WS).has("focus.promises.blocks")).toBe(false);
  render(null, root); host.reset(); team.reset();
  host.state.context = { workspace: "local:one" };
  team.state.scope = { ...team.team(), kind: "personal", key: "p:local:one", workspaceId: "local:one", role: "owner", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: true } };
  await mount();
  await press(root.querySelector<HTMLElement>(".cta"));
  expect(part()).toBeNull();
  expect(team.state.opened).toBe(0);
});

it("offers the title they wrote, says who will see it, and shares it with one press and not before", async () => {
  await mount(); await asha();
  await join("Write the spec");
  expect(session().title).toBe("Write the spec");
  expect(text()).toBe("Share “Write the spec” as what you want to finish?ShareOther wordsAsha sees it, with your name, and so does anyone who joins this block. Others in Studio could read it too.");
  const share = button("Share");
  expect(document.getElementById(share?.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^Asha sees it/);
  expect(entries()).toEqual([]);
  await press(share);
  expect(entries()).toEqual([{ id: `${BLOCK}:me1`, by: "me1", name: "Ben", words: "Write the spec" }]);
  expect(part()?.querySelector("h2")?.textContent).toBe("Finishing in this block");
  expect(lines()).toEqual(["You: Write the spec"]);
  expect(said()).toBe("Shared with this block.");
  expect(document.activeElement).toBe(button("Change"));
});

it("asks for words where the block has only the name Focus gave it, by keyboard, and takes them back", async () => {
  await mount(); await asha();
  await join();
  expect(session().title).toBe("Focus with Asha");
  expect(text()).toBe("Say what you want to finish");
  await press(button("Say what you want to finish"));
  expect(document.activeElement).toBe(field());
  expect(document.getElementById(field().getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/^Asha sees it, with your name/);
  await key("Enter", field());
  expect(entries()).toEqual([]);
  await key("Escape", field());
  expect(document.activeElement).toBe(button("Say what you want to finish"));
  await press(button("Say what you want to finish"));
  await put(field(), "  The   intro ");
  await key("Enter", field());
  expect(lines()).toEqual(["You: The intro"]);
  await press(button("Change"));
  expect(field().value).toBe("The intro");
  await put(field(), "The intro and one chart"); await press(button("Share"));
  expect(entries().map((e) => e.words)).toEqual(["The intro and one chart"]);
  await press(button("Take it back"));
  expect(entries()).toEqual([]);
  // The words they had are offered again, and nothing is pressed for them by the keyboard being there.
  expect(document.activeElement).toBe(button("Other words"));
  expect(text()).toMatch(/^Your words are taken back\.Share “The intro and one chart” as/);
});

it("others' words come in quietly, with how it went beside them, and long ones stay whole", async () => {
  await mount(); await asha();
  await join("Mine"); await press(button("Share"));
  await promise("u2", BLOCK, "Slides", { name: "Asha" });
  await promise("u3", BLOCK, "x".repeat(80), { name: "N".repeat(200) });
  await promise("u4", `${BLOCK}.p9`, "Another block", { name: "Dov" });
  await promise("u5", BLOCK, "Not whole", { id: `${BLOCK}:u6` });
  expect(lines()).toEqual(["You: Mine", "Asha: Slides", `${"N".repeat(200)}: ${"x".repeat(80)}`]);
  expect(said()).toBe("Shared with this block.");
  await promise("u2", BLOCK, "Slides", { name: "Asha", how: "partly" });
  expect(lines()[1]).toBe("Asha: Slides | Partly");
  for (let i = 0; i < 5; i++) await promise(`v${i}`, BLOCK, "W", { name: `Z${i}` });
  expect(lines()).toHaveLength(5);
  await press(button("Show 3 more"));
  expect(lines()).toHaveLength(8);
});

it("one question at the end; the answer stands with the others', and unfinished words go into the next block", async () => {
  await mount(); await asha();
  await join("Write the spec"); await press(button("Share"));
  await promise("u2", BLOCK, "Slides", { name: "Asha", how: "done" });
  await promise("u3", BLOCK, "Tests", { name: "Dov" });
  await pass(26 * MIN);
  expect(session().status).toBe("completed");
  expect(part()?.querySelector("ul")).toBeNull();
  const group = part()?.querySelector("fieldset");
  expect(document.getElementById(group?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe("How did “Write the spec” go?");
  expect(text()).toContain("FinishedPartlyNot this timeSkipAsha and Dov see your answer, with your name, and so does anyone else who was in this block. Others in Studio could read it too.");
  expect(text()).toContain(`In your block until ${plain(timeOfDay(END))}, Asha finished.`);
  await press(button("Partly"));
  expect(entries().find((e) => e.by === "me1")).toMatchObject({ words: "Write the spec", how: "partly" });
  expect(text()).toBe(`Your answer is shown beside your words.In your block until ${plain(timeOfDay(END))}, Asha finished, you partly.Carry it onChange your answer`);
  expect(document.activeElement).toBe(button("Carry it on"));
  await put(intention(), "Something else");
  await press(button("Carry it on"));
  await pass(1);
  expect(intention()?.value).toBe("Write the spec");
  expect(document.activeElement).toBe(intention());
  expect(session().status).toBe("completed");
  // A wrong press is put right.
  await press(button("Change your answer"));
  expect(button("Partly")?.getAttribute("aria-pressed")).toBe("true");
  await press(button("Finished"));
  expect(text()).toContain(", you and Asha finished.");
  expect(button("Carry it on")).toBeUndefined();
  // And it can still be taken back, words and all.
  await press(button("Change your answer")); await press(button("Take it back"));
  expect(entries().map((e) => e.by)).toEqual(["u2", "u3"]);
  expect(text()).toBe(`Your words are taken back.In your block until ${plain(timeOfDay(END))}, Asha finished.`);
});

it("the question can be skipped for good, in every window, and tells nobody", async () => {
  await mount(); await asha();
  await join("Write"); await press(button("Share"));
  await pass(26 * MIN);
  const before = entries();
  await press(button("Skip"));
  expect(part()).toBeNull();
  expect(document.activeElement).toBe(root.querySelector(".cta"));
  expect(entries()).toEqual(before);
  const other = document.createElement("div"); document.body.append(other);
  await mount(other);
  expect(part(other)).toBeNull();
  render(null, other);
});

it("leaving early asks at once, and what came of it goes by itself after a day with their own entry", async () => {
  await mount(); await asha();
  await join("Write"); await press(button("Share"));
  await pass(5 * MIN);
  await press(button("Finish early", root));
  await press(button("Finished"));
  expect(text()).toContain("you finished.");
  await promise("u2", BLOCK, "Slides", { name: "Asha", how: "not" });
  expect(text()).toContain("you finished, Asha not this time.");
  // While a block of their own runs, nothing of the last one shows.
  await act(async () => { team.drop("u2"); });
  await press(root.querySelector<HTMLElement>(".cta"));
  expect(part()).toBeNull();
  await outside("complete");
  await pass(20 * HOUR);
  expect(text()).toContain(`until ${plain(timeOfDay(END))} yesterday, you finished, Asha not this time.`);
  expect(button("Change your answer")).toBeUndefined();
  await pass(4.5 * HOUR);
  expect(part()).toBeNull();
  // Asha's own Focus takes hers away.
  expect(entries().map((e) => e.by)).toEqual(["u2"]);
});

it("a cancelled block takes the words away and asks nothing; brought back, they are offered again", async () => {
  await mount(); await asha();
  await join("Write"); await press(button("Share"));
  await press(button("Cancel", root));
  expect(entries()).toEqual([]);
  expect(part()).toBeNull();
  await promise("u2", BLOCK, "Slides", { name: "Asha", how: "done" });
  expect(part()).toBeNull();
  await press(button("Bring it back", root));
  expect(session().status).toBe("active");
  expect(entries().map((e) => e.by)).toEqual(["u2"]);
  await press(button("Share"));
  expect(lines()).toEqual(["You: Write", "Asha: Slides | Finished"]);
});

it("more time, a pause and a reload stay in the same block, and two windows show the same", async () => {
  await mount(); await asha();
  await join("Write");
  await act(async () => { team.drop("u2"); });
  await outside("extend", { minutes: 15 }); await outside("pause");
  await act(async () => { render(null, root); }); await mount();
  await press(button("Share"));
  expect(entries().map((e) => e.id)).toEqual([`${BLOCK}:me1`]);
  const other = document.createElement("div"); document.body.append(other);
  await mount(other);
  expect(lines(other)).toEqual(["You: Write"]);
  await press(button("Take it back", part(other)));
  expect(lines()).toEqual([]);
  render(null, other);
});

it("a plan's block is found however it was started, each date is its own, and somebody late sees what is there", async () => {
  await act(async () => { for (const [who, name] of [["me1", "Ben"], ["u2", "Asha"]] as const) team.plan(who, "p1", { start: NOW - 20_000, minutes: 45, words: "Writing hour", name }); });
  await promise("u2", `${(NOW - 20_000) / MIN + 45}.p1`, "Slides", { name: "Asha" });
  await promise("u2", `${(NOW - 20_000) / MIN + 45 - 1440}.p1`, "Yesterday's", { name: "Asha" });
  await pass(10 * MIN);
  await mount();
  await press(button("Start", root.querySelector(".coming-due")));
  // What the plan is for is known to everyone in it, so it is not offered as the person's own words.
  expect(session().title).toBe("Writing hour");
  expect(lines()).toEqual(["Asha: Slides"]);
  expect(button("Share")).toBeUndefined();
  await press(button("Say what you want to finish"));
  await put(field(), "The intro"); await press(button("Share"));
  expect(entries().at(-1)).toEqual({ id: `${(NOW - 20_000) / MIN + 45}.p1:me1`, by: "me1", name: "Ben", words: "The intro" });
});

it("whoever is joined is asked too, once they show when they focus", async () => {
  await mount();
  await put(intention(), "Write"); await press(root.querySelector<HTMLElement>(".cta"));
  await promise("u2", BLOCK, "Slides", { name: "Asha" });
  expect(part()).toBeNull();
  await press(root.querySelector<HTMLElement>(".in-focus [role=switch]"));
  expect(lines()).toEqual(["Asha: Slides"]);
  expect(button("Share")).toBeDefined();
});

it("someone who may only look reads it and has nothing to press", async () => {
  team.state.scope = team.team({ role: "viewer" });
  await mount(); await asha();
  await join("Write");
  expect(part()).toBeNull();
  await promise("u2", BLOCK, "Slides", { name: "Asha" });
  expect(lines()).toEqual(["Asha: Slides"]);
  expect(part()?.querySelector("button")).toBeNull();
  await promise("u2", BLOCK, "Slides", { name: "Asha", how: "done" });
  await pass(26 * MIN);
  expect(text()).toBe(`In your block until ${plain(timeOfDay(END))}, Asha finished.`);
  expect(team.state.writes).toEqual([]);
});

it("a refused press keeps the words and says so, in the form, for taking back and for the answer", async () => {
  await mount(); await asha();
  await join("Write");
  team.state.refuse = new Error("no");
  await press(button("Share"));
  expect(field().value).toBe("Write");
  expect(part()?.querySelector("[role=alert]")?.textContent).toBe("Your words were not shared. Try again.");
  team.state.refuse = undefined;
  await press(button("Share"));
  expect(lines()).toEqual(["You: Write"]);
  team.state.refuse = new Error("no");
  await press(button("Take it back"));
  expect(part()?.querySelector("[role=alert]")?.textContent).toBe("Your words could not be taken back. Try again.");
  await pass(26 * MIN);
  await press(button("Finished"));
  expect(part()?.querySelector("[role=alert]")?.textContent).toBe("Your answer was not saved. Try again.");
  expect(button("Finished")).toBeDefined();
});

it("another project shows nothing of it, and nothing is written there", async () => {
  await mount(); await asha();
  await join("Write"); await press(button("Share"));
  await act(async () => { team.say(team.team({ project: "p1" })); }); await flush();
  expect(part()).toBeNull();
  await pass(26 * MIN);
  expect(part()).toBeNull();
  await act(async () => { team.say(team.team()); }); await flush();
  expect(button("Finished")).toBeDefined();
  expect(team.entries("j:acc/org/ws/p1", "focus-promises")).toEqual([]);
});

it("when the block ends while the keyboard is on Change, it goes to the timer card and answers nothing", async () => {
  await mount(); await asha();
  await join("Write"); await press(button("Share"));
  expect(document.activeElement).toBe(button("Change"));
  await pass(26 * MIN);
  expect(button("Finished")).toBeDefined();
  expect(document.activeElement).toBe(root.querySelector(".cta"));
  expect(entries()[0]).not.toHaveProperty("how");
});
