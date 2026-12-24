// @vitest-environment happy-dom
// Settings › Models › Add an assistant: a preset fills in how it starts, so those fields wait under "More details" unless the person
// changed one of them or the host says one is wrong; a command of one's own shows them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { must } from "../../testSupport";
import { RUNTIME_PRESETS, ownDetails, technicalError } from "./harnessLogic";
import { AcpRegistrations } from "./Models";

let root: HTMLElement;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const dialog = () => must(document.querySelector<HTMLElement>(".mini-dialog"), "the dialog");
const button = (scope: ParentNode, name: string) => must([...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name), name);
const press = async (scope: ParentNode, name: string) => { act(() => button(scope, name).click()); await settle(); };
const field = (label: string) => must([...dialog().querySelectorAll("label")].find((l) => l.textContent === label)?.parentElement?.querySelector("input"), label);
const type = async (label: string, v: string) => { act(() => { const i = field(label); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const pick = async (label: string) => { act(() => { const s = must(dialog().querySelector("select"), "the presets"); s.value = label; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const more = () => dialog().querySelector<HTMLDetailsElement>('details[data-more="assistant-details"]');

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  const registrations = { data: [], loading: false, error: undefined, reload: vi.fn(async () => {}), set: vi.fn() };
  act(() => render(h(AcpRegistrations, { registrations, openApp: vi.fn(), toast: vi.fn() } as never), root));
  await press(root, "Add an assistant");
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

it("shows how it starts with no preset, and puts it away once one is picked", async () => {
  expect(more()).toBeNull();
  expect(field("Executable").value).toBe("");
  await pick("ChatGPT (Codex)");
  expect(must(more(), "More details").open).toBe(false);
  expect(more()?.contains(field("Executable"))).toBe(true);
  expect(more()?.contains(field("Argument 1"))).toBe(true);
  expect(more()?.contains(field("Account name"))).toBe(false);
  expect(field("Account name").value).toBe("ChatGPT (Codex)");
  await pick("Pi");
  expect(field("Account name").value).toBe("Pi");
  await type("Account name", "Pi at work");
  await pick("Hermes");
  expect(field("Account name").value).toBe("Pi at work");
});

it("keeps the field being typed in where it is, and opens by itself when the dialog comes back with it", async () => {
  await pick("Claude");
  must(more(), "More details").open = true;
  const exe = field("Executable");
  await type("Executable", "/opt/claude");
  expect(field("Executable")).toBe(exe);
  await press(dialog(), "Cancel");
  await press(root, "Add an assistant");
  expect(must(more(), "More details").open).toBe(true);
  expect(field("Executable").value).toBe("/opt/claude");
  await pick("Pi");
  expect(must(more(), "More details").open).toBe(false);
});

it("opens when what is wrong is in it, and not for the name", async () => {
  await pick("Claude");
  const add = vi.spyOn(api, "registerAcp").mockRejectedValueOnce(new Error("Enter an account name of up to 100 bytes."));
  await press(dialog(), "Add");
  expect(must(more(), "More details").open).toBe(false);
  add.mockRejectedValueOnce(new Error("Enter an executable name or absolute path."));
  await press(dialog(), "Add");
  expect(must(more(), "More details").open).toBe(true);
  expect(dialog().textContent).toContain("Enter an executable name or absolute path.");
});

it("knows its own fields", () => {
  const codex = must(RUNTIME_PRESETS.find((p) => p.command === "codex"), "Codex");
  const as = { command: "codex", args: ["app-server"], profilePath: "" };
  expect(ownDetails(codex, as)).toBe(false);
  expect(ownDetails(codex, { ...as, args: [] })).toBe(true);
  expect(ownDetails(codex, { ...as, args: ["app-server", ""] })).toBe(true);
  expect(ownDetails(codex, { ...as, profilePath: "/home/ana/codex" })).toBe(true);
  expect(technicalError(undefined)).toBe(false);
  expect(technicalError("Enter an absolute profile directory for this runtime.")).toBe(true);
});
