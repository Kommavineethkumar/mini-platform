// @vitest-environment happy-dom
// Settings › Agent › Access › Apps agents may use: what is listed, what a choice saves, what stays in sight, how it is found,
// and that a refusal by a limit says whose choice it was. That the limit holds is tested in crates/mini-host/src/app_limits_tests.rs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { denialWords, readDenial } from "../common/denial";
import { AgentApps, AgentUseSection } from "./AgentApps";
import { agentApps, keptUse, reachesByOthers, stillReaches } from "./agentAppsModel";
import { searchSettings } from "./search";

const action = (app: string, appName: string, agentUse?: "read" | "off") => ({ id: `${app}.list.v1`, appId: `dev.mini.${app}`, appName, ...(agentUse ? { agentUse } : {}) });
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const mount = async (node: unknown, actions: unknown[]) => {
  vi.spyOn(api, "actions").mockResolvedValue(actions as never);
  const save = vi.spyOn(api, "setAgentUse").mockResolvedValue({ apps: {} });
  act(() => render(node as never, root));
  await settle();
  return save;
};
const picks = () => [...root.querySelectorAll<HTMLElement>("select, [role=combobox], button[aria-haspopup=listbox]")];
const label = (el: HTMLElement) => el.getAttribute("aria-label") ?? "";

describe("apps agents may use", () => {
  it("lists each app once by name, each connected tool by itself, and never the Agent", () => {
    const rows = agentApps([action("notes", "Notes"), { ...action("notes", "Notes"), id: "notes.add.v1" }, action("bills", "Bills", "read"), action("agent", "Agent"),
      { id: "mcp.linear.list", appId: "mcp", appName: "MCP · Linear", agentUse: "off" }, { id: "mcp.slack.send", appId: "mcp", appName: "MCP · Slack" }]);
    expect(rows).toEqual([{ id: "dev.mini.bills", name: "Bills", use: "read" }, { id: "mcp.linear", name: "Linear", use: "off" }, { id: "dev.mini.notes", name: "Notes", use: "all" }, { id: "mcp.slack", name: "Slack", use: "all" }]);
  });

  it("says when a closed file app leaves another way to the files", () => {
    const rows = agentApps([action("files", "Files", "off"), action("editor", "Editor"), action("terminal", "Terminal", "read"), action("notes", "Notes", "off")]);
    const of = (id: string) => rows.find((r) => r.id === `dev.mini.${id}`)!;
    expect(stillReaches(of("files"), rows)).toBe("Agents can still reach your files with Editor and Terminal.");
    expect(stillReaches(of("terminal"), rows)).toBe("Agents can still change your files with Editor.");
    expect(stillReaches(of("editor"), rows)).toBeUndefined();
    expect(stillReaches(of("notes"), rows)).toBeUndefined();
  });

  it("shows a few rows and always the limited ones", async () => {
    const many = "ABCDEFGHIJKL".split("").map((c) => action(c.toLowerCase(), `App ${c}`));
    await mount(h(AgentApps, {}), [...many, action("vault", "Vault", "off")]);
    const names = [...root.querySelectorAll(".set-long-rows .ti")].map((e) => e.textContent);
    expect(names).toContain("Vault");
    expect(names.length).toBeLessThan(13);
    expect(root.textContent).toContain("Show all 13");
  });

  it("offers the same choice on the app's own page, and nothing for an app agents can do nothing in", async () => {
    const all = vi.spyOn(api, "actions"), kept = vi.spyOn(api, "coreSettings").mockResolvedValue({ "agent.apps": { "dev.mini.notes": "read" } });
    const show = async (id: string, name: string, actions: unknown[]) => { act(() => render(h(AgentUseSection, { app: { id, name, actions } }), root)); await settle(); };
    await show("dev.mini.notes", "Notes", [{}]);
    expect(picks().map(label)).toEqual(["What agents may do with Notes"]);
    expect(root.textContent).toContain("Can only read");
    act(() => render(null, root));
    await show("dev.mini.theme", "Theme", []);
    expect(root.textContent).toBe("");
    expect(kept).toHaveBeenCalledTimes(1);
    expect(all).not.toHaveBeenCalled();
  });

  it("reads one app's choice as the host does", () => {
    const settings = { "agent.apps": { a: "read", b: "off", c: "later" } };
    expect(["a", "b", "c", "d", "toString"].map((id) => keptUse(settings, id))).toEqual(["read", "off", "off", "all", "all"]);
    expect(keptUse({}, "a")).toBe("all");
    expect(reachesByOthers({ id: "dev.mini.editor", name: "Editor", use: "read" })).toContain("still change your files");
  });

  it("is found by the words a person would try", () => {
    const sections = [{ value: "agent", label: "Agent › Access", icon: "agent" }];
    for (const q of ["limit an app", "apps agents may use", "block an app"]) expect(searchSettings(sections, q)[0]?.row, q).toBe("agent-apps");
  });

  it("says a refusal by a limit was the person's own choice", () => {
    const d = readDenial({ code: "denied_by_rule", message: "Agents may only read Notes (Settings › Agent), so notes.create.v1 was not run.", detail: { reason: "app_limit", limit: "read", app: "Notes" } });
    const w = denialWords(d!);
    expect(w.happened).toBe("Agents may only read Notes. You chose that.");
    expect(w.open).toEqual({ label: "Open Agent and access" });
    expect(w.details).toBe("Blocked action: notes.create.v1");
  });
});
