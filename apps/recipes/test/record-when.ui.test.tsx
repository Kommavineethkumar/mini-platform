// @vitest-environment happy-dom
// biome-ignore-all lint/style/noNonNullAssertion: what is missing fails the test there
// biome-ignore-all lint/suspicious/noExplicitAny: Builder's code and stand-ins, read without their types
// "When something happens in an app you made" in the routine sheet, the ideas for such an app, and its steps in the editor.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import type { Recipe, Routine } from "../src/core";
import { madeTables, nameMade } from "../src/made";
import { madeIdeas } from "../src/madeIdeas";
import { type ActionInfo, type RoutineRow, api } from "../src/ui/api";
import { Editor } from "../src/ui/Editor";
import { MadeIdeas } from "../src/ui/MadeIdeas";
import { RoutineSheet } from "../src/ui/RoutineSheet";

const fields = { name: { type: "string", description: "Name" }, stage: { type: "string", enum: ["New", "Won"], description: "Stage" }, due: { type: "string", format: "date", description: "Due: a date, YYYY-MM-DD" } };
const own = { appId: "app.customers", appName: "Customer list" };
const actions = [
  { ...own, id: "app.customers.people.list.v1", title: "List customers in Customer list", sideEffect: "none", input: { type: "object", properties: { stage: fields.stage } },
    output: { type: "object", "x-record": { table: "people", one: "customer", many: "customers", title: "name", fields: { name: "text", stage: "choice", due: "date" } }, properties: { items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } } },
  { ...own, id: "app.customers.people.add.v1", title: "Add a customer to Customer list", sideEffect: "local", input: { type: "object", properties: fields, required: ["name"] } },
  { ...own, id: "app.customers.widget.v1", title: "Customer list widget", sideEffect: "none", input: {} },
  { appId: "dev.mini.teamboard", id: "teamboard.task.create.v1", title: "Create a team board task", sideEffect: "external", input: {} },
  { appId: "dev.mini.platform", id: "platform.notify.v1", title: "Show a notification", sideEffect: "local", input: {} },
] as unknown as ActionInfo[];
const recipe = { id: "keep", title: "Keep", description: "", icon: "note", category: "other", mode: "ask", apps: [], prompt: "", actions: [], steps: [], inputs: [{ name: "who", label: "Who", type: "text", required: true }] } as unknown as Recipe;
let root: HTMLElement;
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

async function show(el: any) {
  vi.spyOn(mini, "call").mockImplementation((async (id: string) => (id.endsWith("list.v1") ? { total: 3, note: "shared" } : { bots: [], conversations: [] })) as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  vi.spyOn(mini, "hostUrl", "get").mockReturnValue("");
  vi.spyOn(mini.kv, "get").mockResolvedValue(null as never);
  const kept = vi.spyOn(mini.kv, "set").mockResolvedValue(undefined as never);
  Object.defineProperty(mini, "ui", { configurable: true, value: { toast: vi.fn(), setTitle() {} } });
  const save = vi.spyOn(api, "saveRoutine").mockResolvedValue({ id: "rt" } as never), keep = vi.spyOn(api, "save").mockImplementation(async (r) => r);
  root = document.createElement("div"); document.body.append(root);
  await act(async () => { render(el, root); await new Promise((r) => setTimeout(r, 0)); });
  return { save, keep, kept, saved: () => save.mock.calls.at(-1)?.[0] as Routine };
}
/** What is read after the first paint. */
const soon = (see: () => void) => vi.waitFor(see);
const press = async (name: string) => { const b = [...root.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)?.trim() === name || x.textContent?.trim() === name); if (!b) throw new Error(`No “${name}”`); await act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); }); };
const sheet = (o: object = {}) => <RoutineSheet recipe={recipe} actions={actions} installed={new Set(["app.customers", "dev.mini.teamboard"])} onSaved={vi.fn()} onClose={vi.fn()} {...o} />;

it("offers what can happen in an app the person made, asks what exactly, and saves it with the record's fields", async () => {
  const t = await show(sheet());
  await press("When something happens");
  expect([...root.querySelectorAll(".rc-evt-cap")].map((x) => x.textContent)).toEqual(["Customer list", "Board"]);
  await press("A customer’s stage changes to…");
  await soon(() => expect(root.textContent).toContain("3 customers are like that already. It starts with the next one."));
  expect(root.textContent).toContain("This runs only in your Mini");
  expect(root.textContent).toContain("Looks every 5 minutes while Mini is open");
  expect(root.textContent).not.toMatch(/app\.customers|recipes\.record/);
  expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Run now")).toBe(false);
  await press("Save");
  expect(t.saved()).toMatchObject({ schedule: { kind: "event" }, triggerOnEvent: "recipes.record.changed", record: { kind: "becomes", field: "stage", value: "Won", list: "app.customers.people.list.v1" }, eventInputs: { who: "name" } });
});

it("says so when the app is gone, and saves nothing", async () => {
  const start = madeIdeas(madeTables(actions), () => true, [])[0]!.start.record!;
  const row = { id: "rt_a", recipeId: "keep", label: "Mine", inputs: { who: "" }, tzOffsetMinutes: 0, notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], schedule: { kind: "event" }, triggerOnEvent: "recipes.record.changed", record: start, eventInputs: { who: "name" } } as unknown as RoutineRow;
  const t = await show(sheet({ routine: row, actions: actions.slice(3) }));
  expect(root.textContent).toContain("Customer list isn’t here, or no longer keeps customers.");
  await press("Save");
  expect(t.save).not.toHaveBeenCalled();
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Pick something else to wait for.");
});

it("shows an idea before anything is kept, and keeps its recipe with the routine on Save", async () => {
  const idea = madeIdeas(madeTables(actions), () => true, [])[0]!;
  const t = await show(sheet({ recipe: { ...idea.recipe, id: "x" }, idea: true, onKeep: () => api.keepNew(idea.recipe), start: idea.start }));
  expect(root.textContent).toContain("Nothing runs until you save it.");
  expect(root.textContent).toContain("Adds a task to Board for a customer in Customer list.");
  expect(root.textContent).toContain("May leave this computerCreates a team board task"); // what it may do, as for any routine
  expect(t.keep).not.toHaveBeenCalled();
  await press("Save");
  expect(t.keep).toHaveBeenCalledTimes(1);
  expect(t.saved()).toMatchObject({ recipeId: "x", eventInputs: { name: "name" }, inputs: { task: "Follow up" } });
});

it("lists ideas for the apps the person made, and puts them away for good", async () => {
  const onOpen = vi.fn();
  const t = await show(<MadeIdeas recipes={[]} actions={actions} onOpen={onOpen} />);
  await soon(() => expect(root.querySelector(".rc-made-row")).not.toBeNull());
  const rows = [...root.querySelectorAll<HTMLElement>(".rc-made-row")];
  expect(rows.map((r) => r.querySelector(".rc-made-what > span")?.textContent)).toEqual(["When a customer’s stage becomes “Won”, add a task to Board to follow up.", "When a customer is due tomorrow, tell me."]);
  await act(async () => rows[0]!.click());
  expect(onOpen).toHaveBeenCalledTimes(1);
  await press("Hide ideas for the apps you made");
  expect(root.querySelector(".rc-made-row")).toBeNull();
  expect(t.kept).toHaveBeenCalledWith("made-ideas-away", ["app.customers"]);
});

it("offers the app's steps in plain words, with a choice as a list and a date as a day", async () => {
  await show(<Editor recipe={{ ...recipe, actions: ["app.customers.people.add.v1"], steps: [{ action: "app.customers.people.add.v1", input: { name: "{{who}}", stage: "New", due: "{{tomorrow}}" } }] }} actions={nameMade(actions)} onClose={vi.fn()} onSaved={vi.fn()} />);
  const texts = [...root.querySelectorAll(".rc-checks label")].map((l) => l.textContent);
  expect(texts.some((x) => x?.startsWith("Add a customer"))).toBe(true);
  expect(texts.some((x) => x?.startsWith("Find customers"))).toBe(true);
  expect(texts.join(" ")).not.toContain("widget");
  const due = root.querySelector('[data-field="due"]')!, stage = root.querySelector('[data-field="stage"]')!;
  expect(stage.textContent).toContain("New");
  expect(due.textContent).toContain("The day after it runs");
});
