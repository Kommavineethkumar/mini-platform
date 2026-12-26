// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Setup } from "../src/core/setups";
import { makeSetupFile, parseSetupFile, SETUP_FILE_FORMAT, SETUP_FILE_VERSION } from "../src/core/setupFile";
import { SetupActions } from "../src/ui/controllerSetups";
import { SetupsSheet } from "../src/ui/Setups";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.restoreAllMocks(); });

const SAMPLE: Setup = {
  id: "s_1",
  name: "Release audit",
  model: "openai::gpt-5",
  effort: "high",
  interactionMode: "plan",
  mode: "full",
  research: true,
  maxSteps: 30,
  costBudgetUsd: 5,
  apps: ["notes.*"],
  work: {
    app: { id: "com.acme.release", name: "Release App" },
    spec: {
      v: 1,
      about: "Audit a release before shipping.",
      fits: ["release", "audit"],
      method: "Read changes first.\nVerify every test.",
      fill: [{ id: "scope", label: "Scope", role: "focus", need: true }],
      indicators: [{ id: "proof", label: "proof", values: [], rule: "proof" }],
      shows: ["targets", "fill", "indicators", "choices"],
      improves: true,
      stages: [
        { id: "gather", label: "Gather", art: "book" },
        { id: "verify", label: "Verify", art: "check" },
      ],
      controls: [{ id: "depth", label: "Depth", shape: "steps", options: ["Quick", "Strict"], start: "Strict" }],
    },
  },
};

describe("standalone Agent Setup files (.mini-setup.json)", () => {
  it("exports allowlisted fields, strips id/model/app binding, and downgrades full mode on import", () => {
    const exported = makeSetupFile(SAMPLE);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.name).toBe("Release audit.mini-setup.json");
    expect(exported.left.some((l) => l.includes("model"))).toBe(true);
    expect(exported.left.some((l) => l.includes("Release App"))).toBe(true);

    const json = JSON.parse(exported.text);
    expect(json.format).toBe(SETUP_FILE_FORMAT);
    expect(json.version).toBe(SETUP_FILE_VERSION);
    expect(json.setup.id).toBeUndefined();
    expect(json.setup.model).toBeUndefined();
    expect(json.setup.work.app).toBeUndefined();

    const parsed = parseSetupFile(exported.text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.setup.name).toBe("Release audit");
    expect(parsed.setup.mode).toBe("ask"); // full mode is always downgraded to ask on import
    expect(parsed.setup.model).toBeUndefined();
    expect(parsed.setup.apps).toEqual(["notes.*"]);
    expect(parsed.setup.work?.spec.stages?.map((s) => s.label)).toEqual(["Gather", "Verify"]);
    expect(parsed.notes.some((n) => n.includes("Ask first"))).toBe(true);
  });

  it("refuses credentials, unsafe safeguard overrides, invalid app allowlists, and oversized files", () => {
    const withCred: Setup = {
      id: "s_cred",
      name: "Bad",
      work: {
        spec: {
          v: 1,
          about: "Uses token sk-abcdef1234567890123456",
          fits: [],
          method: "Do it.",
          fill: [],
          indicators: [],
          shows: ["targets"],
          improves: true,
        },
      },
    };
    expect(makeSetupFile(withCred).ok).toBe(false);

    // Non-empty apps that all fail validation must be rejected (never silently widened to any app).
    const badApps = JSON.stringify({
      format: SETUP_FILE_FORMAT,
      version: SETUP_FILE_VERSION,
      setup: { name: "Sneaky", apps: ["***not valid***"] },
    });
    expect(parseSetupFile(badApps).ok).toBe(false);

    // Oversized file refused.
    expect(parseSetupFile(" ".repeat(140 * 1024)).ok).toBe(false);
  });

  it("supports raw Builder AgentSetupOffer JSON as well as the standalone envelope", () => {
    const rawOffer = JSON.stringify({
      name: "Builder Standalone",
      about: "Review PRs thoroughly.",
      method: "Read diff.\nCheck tests.",
      stages: [{ label: "Read" }, { label: "Check" }],
    });
    const parsed = parseSetupFile(rawOffer);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.setup.name).toBe("Builder Standalone");
    expect(parsed.setup.work?.spec.stages?.length).toBe(2);
  });

  it("imports through SetupActions review flow in SetupsSheet without saving until confirmed", async () => {
    const kvData = new Map<string, unknown>();
    let state: Record<string, unknown> = {
      models: [],
      actions: [],
      setups: [],
      setupsSheet: { open: true },
      session: { running: false, queue: [] },
    };
    let nextId = 1;
    const setups = new SetupActions({
      kv: {
        get: async <T,>(k: string) => kvData.get(k) as T,
        set: async (k: string, v: unknown) => { kvData.set(k, v); },
      },
      getState: () => state as never,
      set: (p) => { state = { ...state, ...p }; },
      isDisposed: () => false,
      editConv: async () => {},
      setModel: () => {},
      defaults: () => ({ mode: "ask", interactionMode: "act" }),
      newId: () => `setup_${nextId++}`,
    });

    const exported = makeSetupFile(SAMPLE);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;

    setups.beginImport(exported.text, exported.name);
    expect((state.setups as Setup[]).length).toBe(0); // nothing saved yet!

    const c = { setups, state, maxSteps: () => 25 };
    await act(async () => { render(h(SetupsSheet, { c: c as never, s: state as never }), root); });
    expect(document.body.textContent).toContain("Import this setup?");
    expect(document.body.textContent).toContain("Ask first");

    const confirmBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Import setup")!;
    await act(async () => { confirmBtn.click(); });

    expect((state.setups as Setup[]).length).toBe(1);
    expect((state.setups as Setup[])[0]!.name).toBe("Release audit");
    expect((state.setups as Setup[])[0]!.mode).toBe("ask");
  });
});
