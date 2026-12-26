// @vitest-environment happy-dom
// Settings > Tools for the agent > Add tools: the "Start from" picker for Slack and Figma, and its Vault token picker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { vaultLocked } from "../../state";
import { confirmDlg } from "../../state/store";
import { McpServers } from "../settings/McpServers";

const navigate = vi.fn();
const props = { navigate, openApp: () => {}, toast: () => {} };
let root: HTMLDivElement;
const item = (id: string, title: string, kind = "api_key") => ({ id, kind, title, createdAt: 1, updatedAt: 1 });
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vaultLocked.value = false;
  vi.spyOn(api, "mcpServers").mockResolvedValue({ servers: [], path: "/x/mcp.json" } as never);
});
afterEach(() => { render(null, root); root.remove(); confirmDlg.value = null; navigate.mockReset(); vi.restoreAllMocks(); });
const added = { name: "slack", transport: "stdio", command: "npx", args: ["-y"], env: {}, headers: {}, enabled: true, consented: false, status: "needs_consent", sideEffect: "external", tools: [] };
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const text = () => document.body.textContent ?? "";
const mount = async () => { await act(() => { render(h(McpServers as never, props as never), root); }); await settle(); };
const click = async (label: string) => {
  const b = [...document.body.querySelectorAll("button, [role=menuitem]")].filter((x) => x.textContent?.trim() === label).pop() as HTMLElement | undefined;
  if (!b) throw new Error(`no button ${label}`);
  await act(() => { b.click(); }); await settle();
};
const control = (label: string) => {
  const l = [...document.body.querySelectorAll("label")].find((x) => x.textContent === label);
  return document.getElementById(l?.getAttribute("for") ?? "") as HTMLSelectElement & HTMLInputElement | null;
};
const optionTexts = (label: string) => [...(control(label)?.options ?? [])].map((o) => o.textContent);
const choose = async (label: string, value: string) => {
  const s = control(label);
  if (!s) throw new Error(`no field ${label}`);
  await act(() => { s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
};
const openAdd = async () => { await mount(); await click("Add tools"); };

describe("Add tools: Start from", () => {
  it("offers an address or command, Slack and Figma when adding", async () => {
    await openAdd();
    expect(optionTexts("Start from")).toEqual(["An address or a command", "Slack", "Figma"]);
    expect(control("Start from")?.value).toBe("");
  });

  it("offers nothing of the kind when editing a server", async () => {
    vi.spyOn(api, "mcpServers").mockResolvedValue({ servers: [{ name: "files", transport: "stdio", command: "npx", args: [], tools: [], enabled: true, status: "idle", consented: true, sideEffect: "local", env: {}, headers: {}, wag: false }], path: "/x" } as never);
    await mount();
    await act(() => { (document.body.querySelector("button[aria-label='Server files']") as HTMLElement).click(); });
    await click("Edit");
    await settle();
    expect(text()).toContain("Edit files");
    expect(control("Start from")).toBeFalsy();
  });

  it("picking Slack fills a pinned stdio draft and shows plain steps", async () => {
    vi.spyOn(api, "vaultItems").mockResolvedValue([item("vi_1", "Work Slack")] as never);
    await openAdd();
    await choose("Start from", "slack");
    expect(control("Name")?.value).toBe("slack");
    expect(control("Command")?.value).toBe("npx");
    expect(control("Arguments")?.value).toBe("-y slack-mcp-server@1.3.0 --transport stdio");
    expect(document.body.querySelectorAll("ol.set-sub li").length).toBeGreaterThanOrEqual(3);
    expect(text()).toContain("Slack token");
  });

  it("lists Vault items by title only, keys and logins, never an id", async () => {
    vi.spyOn(api, "vaultItems").mockResolvedValue([item("vi_b", "Zed login", "login"), item("vi_a", "Alpha key"), item("vi_n", "A note", "note")] as never);
    await openAdd();
    await choose("Start from", "figma");
    expect(optionTexts("Figma token")).toEqual(["Choose an item", "Alpha key", "Zed login"]);
    expect(text()).not.toMatch(/vi_[ab]/);
  });

  it("a locked Vault shows the unlock line and no picker, and Open Vault goes to the Vault", async () => {
    vaultLocked.value = true;
    const items = vi.spyOn(api, "vaultItems").mockResolvedValue([]);
    await openAdd();
    await choose("Start from", "slack");
    expect(text()).toContain("Unlock your Vault to pick your Slack token.");
    expect(control("Slack token")).toBeFalsy();
    expect(items).not.toHaveBeenCalled();
    await click("Open Vault");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "vault" });
    expect(text()).not.toContain("Start from");
  });

  it("an empty Vault says to save the token first", async () => {
    vi.spyOn(api, "vaultItems").mockResolvedValue([item("vi_n", "A note", "note")] as never);
    await openAdd();
    await choose("Start from", "slack");
    expect(text()).toContain("Your Vault has no keys or logins yet. Save your Slack token there first.");
    expect(control("Slack token")).toBeFalsy();
  });

  it("a Vault that cannot be read says so and can be tried again", async () => {
    const items = vi.spyOn(api, "vaultItems").mockRejectedValueOnce(new Error("Vault unavailable")).mockResolvedValue([item("vi_1", "Work Slack")] as never);
    await openAdd();
    await choose("Start from", "slack");
    expect(text()).toContain("Mini cannot read your Vault");
    await click("Try again");
    expect(items).toHaveBeenCalledTimes(2);
    expect(control("Slack token")).toBeTruthy();
  });

  it("choosing an item writes a Vault reference, and Continue sends it", async () => {
    vi.spyOn(api, "vaultItems").mockResolvedValue([item("vi_1", "Work Slack")] as never);
    const put = vi.spyOn(api, "mcpPut").mockResolvedValue(added as never);
    await openAdd();
    await choose("Start from", "slack");
    await choose("Slack token", "vi_1");
    expect(control("Environment")?.value).toBe("SLACK_MCP_XOXP_TOKEN=vault:vi_1");
    await click("Continue");
    expect(put).toHaveBeenCalledTimes(1);
    const [name, body] = put.mock.calls[0] as [string, Record<string, unknown>];
    expect(name).toBe("slack");
    expect(JSON.stringify(body)).toContain("vault:vi_1");
    expect(body).toMatchObject({ command: "npx", args: ["-y", "slack-mcp-server@1.3.0", "--transport", "stdio"] });
    expect(text()).toContain("Allow slack?");
  });

  it("Continue without a token asks for one and sends nothing", async () => {
    vi.spyOn(api, "vaultItems").mockResolvedValue([item("vi_1", "Figma key")] as never);
    const put = vi.spyOn(api, "mcpPut").mockResolvedValue(added as never);
    await openAdd();
    await choose("Start from", "figma");
    await click("Continue");
    expect(put).not.toHaveBeenCalled();
    expect(text()).toContain("Pick the Figma token from your Vault.");
  });

  it("changing the starting point after typing asks before it replaces the fields", async () => {
    vi.spyOn(api, "vaultItems").mockResolvedValue([item("vi_1", "Work Slack")] as never);
    await openAdd();
    await choose("Start from", "slack");
    const name = control("Name");
    if (!name) throw new Error("no Name field");
    await act(() => { name.value = "team-chat"; name.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
    await choose("Start from", "figma");
    expect(confirmDlg.value?.title).toBe("Replace what you typed?");
    expect(control("Name")?.value).toBe("team-chat");
    await act(async () => { await confirmDlg.value?.run(); }); await settle();
    expect(control("Name")?.value).toBe("figma");
  });
  it("Continue with a locked Vault still tells the person what is missing", async () => {
    vaultLocked.value = true;
    const put = vi.spyOn(api, "mcpPut").mockResolvedValue(added as never);
    await openAdd();
    await choose("Start from", "slack");
    await click("Continue");
    expect(put).not.toHaveBeenCalled();
    expect(text()).toContain("Pick the Slack token from your Vault.");
  });

  it("picking the token alone does not count as typing, so changing the starting point does not ask", async () => {
    vi.spyOn(api, "vaultItems").mockResolvedValue([item("vi_1", "Work Slack")] as never);
    await openAdd();
    await choose("Start from", "slack");
    await choose("Slack token", "vi_1");
    await choose("Start from", "figma");
    expect(confirmDlg.value).toBeNull();
    expect(control("Name")?.value).toBe("figma");
  });
});
