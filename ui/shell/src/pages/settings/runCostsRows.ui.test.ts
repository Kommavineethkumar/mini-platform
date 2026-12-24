// @vitest-environment happy-dom
// Settings › Agent › Models › What a run costs: the two rows people look for, where search finds them, and what is saved.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type ModelProvider } from "../../api/client";
import { AGENT_APP } from "../../state/labs";
import { apps } from "../../state/store";
import { libraryFormDefs } from "../library/labKeys";
import { SETTING_WANTED } from "./SettingsUi";
import { RunCostsGroup } from "./RunCosts";
import { RUN_COST_KEYS, backupChoices, backupLine, limitLine, readAmount, runCosts } from "./runCostsModel";
import { searchSettings } from "./search";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); apps.value = [{ id: AGENT_APP, enabled: true, manifest: { name: "Agent" } } as never]; });
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; vi.restoreAllMocks(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const SERVICES = [{ id: "anthropic", kind: "anthropic", models: ["claude-opus-5-6"] }, { id: "work", kind: "openai", models: ["gpt-6"] }, { id: "ollama", kind: "ollama", baseUrl: "http://127.0.0.1:11434", models: ["qwen4"] }] as ModelProvider[];
const mount = async (saved: Record<string, unknown> = {}, providers?: ModelProvider[]) => {
  vi.spyOn(api, "settings").mockResolvedValue(saved);
  const save = vi.spyOn(api, "saveSettings").mockResolvedValue({} as never);
  act(() => render(h(RunCostsGroup, { providers }), root));
  await settle();
  return save;
};
const field = () => root.querySelector("input") as HTMLInputElement;
const toggle = () => root.querySelector('button[role="switch"]') as HTMLButtonElement;
const type = async (text: string) => {
  act(() => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle();
};

describe("What a run costs", () => {
  it("shows no limit and the cheaper model on for a new Mini, and nothing without the Agent", async () => {
    await mount();
    expect(field().value).toBe("");
    expect(root.textContent).toContain("No limit: a run spends what it needs.");
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    act(() => { apps.value = []; });
    expect(root.textContent).toBe("");
  });

  it("saves each change by itself, and only what changed", async () => {
    const save = await mount({ costBudgetUsd: "1", maxSteps: 40 });
    await type("$2,50");
    expect(save.mock.calls).toEqual([[AGENT_APP, { costBudgetUsd: "2.50" }]]);
    expect(field().value).toBe("2.50");
    await type("2.50");
    expect(save).toHaveBeenCalledTimes(1);
    act(() => toggle().click());
    await settle();
    expect(save).toHaveBeenLastCalledWith(AGENT_APP, { easySteps: false });
    await type("");
    expect(save).toHaveBeenLastCalledWith(AGENT_APP, { costBudgetUsd: "" });
  });

  it("says what to type for text that is not an amount, and saves nothing", async () => {
    const save = await mount({ costBudgetUsd: "1" });
    await type("two");
    expect(root.textContent).toContain("Type an amount, such as 2.50");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(save).not.toHaveBeenCalled();
    act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(field().value).toBe("1");
    expect(root.textContent).not.toContain("Type an amount");
  });

  it("puts the old value back and says so when Mini cannot save", async () => {
    (await mount({ costBudgetUsd: "1" })).mockRejectedValue(new Error("no"));
    await type("5");
    expect(field().value).toBe("1");
    expect(root.textContent).toContain("Your change was not saved.");
  });
});

describe("If a model is down", () => {
  it("is a choice only once there are two models, one was chosen, or a search asks for it", async () => {
    await mount({}, SERVICES.slice(0, 1));
    expect(root.textContent).not.toContain("Backup model");
    act(() => { document.dispatchEvent(new CustomEvent(SETTING_WANTED, { detail: "backup-model" })); });
    expect(root.textContent).toContain("Backup model");
    act(() => render(null, root));
    await mount({}, SERVICES);
    expect(root.textContent).toContain("Backup model");
    expect(root.textContent).toContain("Mini waits, and asks you before another one goes on.");
    act(() => render(null, root));
    await mount({ fallbackModel: "gone::x" }, []);
    expect(root.textContent).toContain("This model is not there any more.");
  });
  it("says where the chat is then sent, and names models as the Agent does", () => {
    const all = backupChoices(SERVICES);
    expect(all.map((c) => c.value)).toEqual(["anthropic::claude-opus-5-6", "work::gpt-6", "ollama::qwen4"]);
    expect(backupLine("work::gpt-6", all)).toContain("The chat is then sent to OpenAI.");
    expect(backupLine("gpt-6", all)).toContain("The chat is then sent to OpenAI.");
    expect(backupLine("ollama::qwen4", all)).toContain("It runs on your own computer.");
    expect(backupLine("ollama::qwen4", backupChoices([{ ...SERVICES[2]!, baseUrl: "https://ollama.example.com" }]))).toContain("The chat is then sent to ollama.example.com.");
  });
});

describe("the pure part", () => {
  it("reads amounts as people write them", () => {
    for (const [text, kept] of [["2", "2"], ["$ 2.50", "2.50"], ["2,5", "2.5"], [".5", "0.5"], ["3.", "3"], ["1 000", "1000"], ["", ""], ["0", "0"], ["-1", undefined], ["1.2.3", undefined], ["1,000", undefined], ["five", undefined]] as const) expect(readAmount(text), text).toBe(kept);
  });
  it("shows a limit the Agent cannot use as none, and says what 0 does", () => {
    expect(runCosts({ costBudgetUsd: "lots", easySteps: "no" })).toEqual({ costBudgetUsd: "", easySteps: true, fallbackModel: "" });
    expect(runCosts({ costBudgetUsd: 2, easySteps: false })).toEqual({ costBudgetUsd: "2", easySteps: false, fallbackModel: "" });
    expect(limitLine("0")).toContain("cannot use a model");
  });
  it("mirrors the Agent's manifest, whose own page in the Library leaves the two rows out", () => {
    const defs = (JSON.parse(readFileSync(resolve(__dirname, "../../../../../apps/agent/manifest.json"), "utf8")) as { settings: { key: string; default: unknown }[] }).settings;
    const none = runCosts(undefined);
    for (const k of RUN_COST_KEYS) {
      expect(defs.find((d) => d.key === k)?.default, k).toBe(none[k]);
      expect(libraryFormDefs(AGENT_APP, defs).map((d) => d.key), k).not.toContain(k);
    }
  });
  it("is found by the words people search for", () => {
    const models = [{ value: "models", label: "Models", icon: "cpu" }];
    for (const [q, row] of [["spending", "run-spending-limit"], ["budget", "run-spending-limit"], ["cheaper model", "run-easy-steps"], ["easy steps", "run-easy-steps"], ["backup model", "backup-model"], ["fallback", "backup-model"], ["model is down", "backup-model"]] as const) expect(searchSettings(models, q)[0], q).toMatchObject({ value: "models", row });
  });
});
