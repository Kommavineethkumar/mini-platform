// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError, type Channel } from "../../api/client";
import { eventTaps } from "../../state/store";
import { sectionOf } from "../settings";
import { navItemById } from "../settings/nav";
import { ChannelsPanel } from "./index";

const TOKEN = "123456:AAH-secret-bot-token";
const CODE = "MINI-7K3Q-9TWX";
const HINT = "Create a bot with @BotFather in Telegram and paste its token here.";
const telegram = (patch: Partial<Channel> = {}): Channel => ({
  id: "telegram", name: "Telegram", state: "off", hasToken: false, enabled: false, accounts: [],
  credentials: [{ key: "token", label: "Bot token", help: "" }], available: true, setupHelp: HINT, accountLabel: "Telegram ID", ...patch,
});
/** A platform that needs two secrets. */
const slack = (patch: Partial<Channel> = {}) => telegram({
  id: "slack", name: "Slack", accountLabel: "Member ID", setupHelp: "1. Create a Slack app.\n2. Turn on Socket Mode.",
  credentials: [{ key: "appToken", label: "App-level token", help: "Starts with xapp-." }, { key: "botToken", label: "Bot token", help: "Starts with xoxb-." }], ...patch,
});
/** A platform that needs none: nothing to save, so the host says nothing is missing. */
const messages = (patch: Partial<Channel> = {}) => telegram({
  id: "imessage", name: "iMessage", hasToken: true, credentials: [], accountLabel: "Phone number or email", setupHelp: "Allow Mini to read Messages in System Settings.", ...patch,
});
const ready = (patch: Partial<Channel> = {}) => telegram({ state: "on", hasToken: true, enabled: true, bot: { handle: "mini_owner_bot" }, ...patch });

let root: HTMLDivElement;
let channels: Channel[];
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const mount = async () => { await act(() => render(h(ChannelsPanel, null), root)); await settle(); };
const found = <T,>(el: T | null | undefined, what: string): T => { if (!el) throw new Error(`not on the page: ${what}`); return el; };
const button = (label: string, scope: ParentNode = root) => found([...scope.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label), label);
const click = async (label: string, scope?: ParentNode) => { await act(() => button(label, scope).click()); await settle(); };
const dialog = () => found(document.querySelector('[role="dialog"]'), "dialog");
const field = (label: string) => found(document.getElementById(found([...root.querySelectorAll("label")].find((l) => l.textContent === label), label).htmlFor), label) as HTMLInputElement;
const input = async (label: string, value: string) => { await act(() => { const el = field(label); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const changed = async () => { await act(() => { for (const tap of eventTaps) tap({ type: "channels.changed", at: Date.now() }); }); await settle(); };
const only = () => found(channels[0], "the first channel");

beforeEach(() => {
  channels = [telegram()];
  root = document.createElement("div"); document.body.appendChild(root);
  vi.spyOn(api, "channels").mockImplementation(async () => ({ channels: structuredClone(channels) }));
  vi.spyOn(api, "setChannel").mockImplementation(async (id, body) => {
    const c = found(channels.find((x) => x.id === id), id);
    if (body.token || body.credentials) Object.assign(c, { hasToken: true, enabled: true, state: "connecting", bot: { handle: "mini_owner_bot" } });
    if (body.enabled !== undefined) Object.assign(c, { enabled: body.enabled, state: body.enabled ? "on" : "off" });
    return structuredClone(c);
  });
  vi.spyOn(api, "removeChannel").mockImplementation(async (id) => { channels = channels.map((c) => (c.id === id ? telegram() : c)); return null; });
  vi.spyOn(api, "pairChannel").mockImplementation(async () => ({ code: CODE, expiresAt: new Date(Date.now() + 9 * 60_000).toISOString() }));
  vi.spyOn(api, "connectChannelAccount").mockImplementation(async (id, accountId) => {
    for (const a of found(channels.find((x) => x.id === id), id).accounts) if (a.id === accountId) a.state = "connected";
    return null;
  });
  vi.spyOn(api, "disconnectChannelAccount").mockImplementation(async (id, accountId) => {
    const c = found(channels.find((x) => x.id === id), id);
    c.accounts = c.accounts.filter((a) => a.id !== accountId);
    return null;
  });
});
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Channels settings", () => {
  it("is a Settings section next to Mini Relay", () => {
    const system = found(navItemById("devices"), "Devices and remote access").tabs.map((t) => t.section);
    expect(system.indexOf("channels")).toBe(system.indexOf("relay") + 1);
    expect(sectionOf("channels")).toBe("channels");
    expect(sectionOf("telegram")).toBe("channels");
  });

  it("asks for a bot token when there is none, with the platform's own hint", async () => {
    await mount();
    expect(field("Bot token").type).toBe("password");
    expect(root.textContent).toContain("Create a bot with @BotFather in Telegram and paste its token here");
    expect(root.textContent).toContain("Chat with Mini from another app. Sending, paying and deleting still need your OK in Mini.");
    expect(root.textContent).not.toContain("Connect an account");
    expect(button("Save").disabled).toBe(true);
  });

  it("keeps each setup form behind its own row until it is opened, and draws what is set up first", async () => {
    channels = [slack(), ready()];
    await mount();
    const row = found(root.querySelector('[data-setting="channel-slack"] details'), "the Slack row") as HTMLDetailsElement;
    expect(row.open).toBe(false);
    expect(row.querySelector("summary")?.textContent).toContain("Needs an app you make on Slack’s developer site. Set up in 2 steps, most of them in Slack.");
    expect(root.querySelector('[data-setting="channel-telegram"] details')).toBeNull();
    const cards = [...root.querySelectorAll("[data-setting]")].map((el) => el.getAttribute("data-setting"));
    expect(cards.indexOf("channel-telegram")).toBeLessThan(cards.indexOf("channel-slack"));
  });

  it("puts Telegram first and the ones that start on a developer site last", async () => {
    channels = [slack(), telegram({ id: "signal", name: "Signal" }), telegram(), telegram({ id: "whatsapp", name: "WhatsApp" })];
    await mount();
    const rows = [...root.querySelectorAll(".chan-add")];
    expect(rows.map((el) => el.getAttribute("data-setting"))).toEqual(["channel-telegram", "channel-signal", "channel-slack", "channel-whatsapp"]);
    expect(rows.map((el) => (el.textContent ?? "").includes("developer site"))).toEqual([false, false, true, true]);
  });

  it("draws one card per channel and gives an unknown platform a neutral hint", async () => {
    channels = [telegram(), telegram({ id: "signal", name: "Signal", setupHelp: "" })];
    await mount();
    expect(root.querySelectorAll('input[type="password"]').length).toBe(2);
    expect(root.textContent).toContain("Paste the bot token for Signal here");
    expect(root.textContent?.split("@BotFather").length).toBe(2);
  });

  it("saves the token, then forgets it: not in the field, not on the page", async () => {
    await mount();
    await input("Bot token", TOKEN);
    await click("Save");
    expect(api.setChannel).toHaveBeenCalledWith("telegram", { token: TOKEN });
    expect(root.innerHTML).not.toContain(TOKEN);
    expect(root.querySelector('input[type="password"]')).toBeNull();
    expect(root.textContent).toContain("@mini_owner_bot");
    expect(root.textContent).toContain("Connecting…");
    expect(vi.mocked(api.channels).mock.calls.length).toBe(2);
  });

  it("forgets a token the host refused, and says why", async () => {
    vi.mocked(api.setChannel).mockRejectedValue(new HostError(400, { code: "invalid_input", message: "Telegram did not accept this token." }));
    await mount();
    await input("Bot token", TOKEN);
    await click("Save");
    expect(root.textContent).toContain("Telegram did not accept this token.");
    expect(field("Bot token").value).toBe("");
    expect(root.innerHTML).not.toContain(TOKEN);
  });

  it("shows the bot's handle and each state, with the error text when there is one", async () => {
    channels = [ready()];
    await mount();
    expect(root.textContent).toContain("@mini_owner_bot");
    const state = () => found(root.querySelector('[role="status"]'), "state").textContent;
    expect(state()).toBe("On");
    channels = [ready({ state: "off", enabled: false })]; await changed();
    expect(state()).toBe("Off");
    channels = [ready({ state: "connecting" })]; await changed();
    expect(state()).toBe("Connecting…");
    channels = [ready({ state: "error", error: "Telegram no longer accepts this bot token." })]; await changed();
    expect(state()).toBe("Error");
    expect(found(root.querySelector('[role="alert"]'), "alert").textContent).toContain("Telegram no longer accepts this bot token.");
  });

  it("turns a channel off and on with its switch", async () => {
    channels = [ready()];
    await mount();
    expect(button("Telegram").getAttribute("aria-checked")).toBe("true");
    await click("Telegram");
    expect(api.setChannel).toHaveBeenLastCalledWith("telegram", { enabled: false });
    expect(button("Telegram").getAttribute("aria-checked")).toBe("false");
    await click("Telegram");
    expect(api.setChannel).toHaveBeenLastCalledWith("telegram", { enabled: true });
    expect(button("Telegram").getAttribute("aria-checked")).toBe("true");
  });

  it("removes a channel only after confirmation", async () => {
    channels = [ready()];
    await mount();
    await click("Remove");
    await click("Cancel", dialog());
    expect(api.removeChannel).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click("Remove");
    await click("Remove Telegram", dialog());
    expect(api.removeChannel).toHaveBeenCalledWith("telegram");
    expect(field("Bot token").value).toBe("");
  });

  it("offers Remove again when a removal left something behind", async () => {
    // What the host lists after a removal that could not reach the portal: no credential, the inbox still there.
    channels = [telegram({ webhook: { url: "https://portal.example/portal/v1/hooks/abc", verifyToken: "whv_secret" } })];
    await mount();
    expect(field("Bot token").value).toBe("");
    expect(root.textContent).toContain("Removing Telegram did not finish");
    await click("Remove");
    await click("Remove Telegram", dialog());
    expect(api.removeChannel).toHaveBeenCalledWith("telegram");
    // Finished: nothing left, so nothing to remove.
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Save"]);
  });

  it("shows a pairing code with its expiry, and drops it once a pending account appears", async () => {
    channels = [ready()];
    await mount();
    await click("Connect an account");
    expect(api.pairChannel).toHaveBeenCalledWith("telegram");
    expect(root.textContent).toContain(CODE);
    expect(root.textContent).toContain("Send this code to your bot in Telegram. It works once, for 9 minutes.");
    expect(root.textContent).toContain("Expires in 9 minutes");
    // An unrelated change keeps the code; it is nowhere but this page.
    await changed();
    expect(root.textContent).toContain(CODE);
    only().accounts = [{ id: "a1", handle: "vinny", name: "Vinny", state: "pending", since: new Date().toISOString() }];
    await changed();
    expect(root.textContent).not.toContain(CODE);
    expect(root.textContent).toContain("Vinny");
    expect(button("Connect")).toBeTruthy();
    expect(button("Don't connect")).toBeTruthy();
  });

  it("drops the pairing code when it expires", async () => {
    channels = [ready()];
    vi.mocked(api.pairChannel).mockImplementation(async () => ({ code: CODE, expiresAt: new Date(Date.now() + 40).toISOString() }));
    await mount();
    await click("Connect an account");
    expect(root.textContent).toContain(CODE);
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    expect(root.textContent).not.toContain(CODE);
  });

  it("connects or declines a pending account", async () => {
    channels = [ready({ accounts: [{ id: "a1", handle: "vinny", state: "pending", since: new Date().toISOString() }] })];
    await mount();
    await click("Connect");
    expect(api.connectChannelAccount).toHaveBeenCalledWith("telegram", "a1");
    expect(button("Disconnect")).toBeTruthy();
    only().accounts = [{ id: "a2", handle: "stranger", state: "pending", since: new Date().toISOString() }];
    await changed();
    await click("Don't connect");
    expect(api.disconnectChannelAccount).toHaveBeenCalledWith("telegram", "a2");
    expect(root.textContent).not.toContain("@stranger");
  });

  it("disconnects a connected account", async () => {
    channels = [ready({ accounts: [{ id: "a1", handle: "vinny", state: "connected", since: new Date().toISOString() }] })];
    await mount();
    expect(root.textContent).toContain("@vinny");
    await click("Disconnect");
    expect(api.disconnectChannelAccount).toHaveBeenCalledWith("telegram", "a1");
    expect(root.textContent).not.toContain("@vinny");
  });

  it("refetches when the host says channels changed, and ignores other events", async () => {
    await mount();
    expect(api.channels).toHaveBeenCalledTimes(1);
    await act(() => { for (const tap of eventTaps) tap({ type: "apps.changed", at: Date.now() }); }); await settle();
    expect(api.channels).toHaveBeenCalledTimes(1);
    channels = [ready()];
    await changed();
    expect(api.channels).toHaveBeenCalledTimes(2);
    expect(root.textContent).toContain("@mini_owner_bot");
  });

  it("says so when the host offers no channels", async () => {
    channels = [];
    await mount();
    expect(root.textContent).toContain("No channels are available on this Mini.");
  });

  it("shows a failed load with a way to retry, and a failed action beside its card", async () => {
    vi.mocked(api.channels).mockRejectedValueOnce(new HostError(500, { code: "internal", message: "The host could not read channels." }));
    await mount();
    expect(root.textContent).toContain("Channels are unavailable");
    channels = [ready()];
    await click("Try again");
    expect(root.textContent).toContain("@mini_owner_bot");
    vi.mocked(api.pairChannel).mockRejectedValue(new HostError(409, { code: "conflict", message: "This channel already has five accounts." }));
    await click("Connect an account");
    expect(root.textContent).toContain("This channel already has five accounts.");
  });

  it("shows every account's numeric id, and tells the owner to check a pending one against the chat", async () => {
    // Both chose the owner's name; only the id tells them apart.
    channels = [ready({ accounts: [
      { id: "123456789", handle: "vinny", name: "Vinny", state: "pending", since: new Date().toISOString() },
      { id: "987654321", name: "Vinny", state: "connected", since: new Date().toISOString() },
    ] })];
    await mount();
    expect(root.textContent).toContain("Telegram ID 123456789");
    expect(root.textContent).toContain("Telegram ID 987654321");
    expect(root.textContent).toContain("Connect it only if this account is yours: its Telegram ID must match the one your bot sent you in the chat.");
  });

  it("takes a new token when the saved one stopped working, and only then", async () => {
    channels = [ready()];
    await mount();
    expect(() => field("Bot token")).toThrow();
    only().state = "error"; only().error = "Telegram rejected the bot token. Paste a new one in Settings."; await changed();
    expect(button("Save").disabled).toBe(true);
    await input("Bot token", `  ${TOKEN} `);
    await click("Save");
    expect(api.setChannel).toHaveBeenCalledWith("telegram", { token: TOKEN });
    expect(root.innerHTML).not.toContain(TOKEN);
    expect(() => field("Bot token")).toThrow();
  });

  // ---- platforms that are not "one bot token": everything on the card comes from what the host says about them.

  it("asks for every credential a platform needs, with its setup steps, and saves them together", async () => {
    channels = [slack()];
    await mount();
    expect(root.querySelectorAll('input[type="password"]').length).toBe(2);
    // Several setup lines are a numbered list: the list draws the numbers, the steps keep their words.
    expect([...root.querySelectorAll("ol.hint li")].map((li) => li.textContent)).toEqual(["Create a Slack app.", "Turn on Socket Mode."]);
    expect(root.textContent).toContain("Starts with xapp-.");
    expect(root.textContent).toContain("Starts with xoxb-.");
    expect(root.textContent).not.toContain("BotFather");
    // Every field is wanted before anything is sent.
    await input("App-level token", "xapp-SECRET-A");
    expect(button("Save").disabled).toBe(true);
    await input("Bot token", " xoxb-SECRET-B ");
    await click("Save");
    expect(api.setChannel).toHaveBeenCalledTimes(1);
    expect(api.setChannel).toHaveBeenCalledWith("slack", { credentials: { appToken: "xapp-SECRET-A", botToken: "xoxb-SECRET-B" } });
    expect(root.innerHTML).not.toContain("SECRET");
    expect(root.querySelector('input[type="password"]')).toBeNull();
  });

  it("empties every credential field while the request is still out, whatever the host answers", async () => {
    channels = [slack()];
    let seen: string[] = [];
    vi.mocked(api.setChannel).mockImplementationOnce(async () => {
      // The request is on its way and has not been answered: the page has drawn again by now.
      await new Promise((r) => setTimeout(r, 5));
      seen = [...root.querySelectorAll<HTMLInputElement>('input[type="password"]')].map((el) => el.value);
      throw new HostError(400, { code: "invalid_input", message: "Slack rejected the credentials. Save new ones in Settings." });
    });
    await mount();
    await input("App-level token", "xapp-SECRET-A");
    await input("Bot token", "xoxb-SECRET-B");
    await click("Save");
    expect(seen).toEqual(["", ""]);
    expect(root.textContent).toContain("Slack rejected the credentials. Save new ones in Settings.");
    expect(root.innerHTML).not.toContain("SECRET");
    expect(field("App-level token").value).toBe("");
    expect(field("Bot token").value).toBe("");
  });

  it("shows the credential fields again when a several-field channel is in error", async () => {
    channels = [slack({ hasToken: true, enabled: true, state: "error", error: "Slack rejected the credentials. Save new ones in Settings." })];
    await mount();
    expect(root.querySelectorAll('input[type="password"]').length).toBe(2);
    expect(root.querySelector("ol.hint li")?.textContent).toBe("Create a Slack app.");
  });

  it("turns on a platform that needs no credential without asking for one", async () => {
    channels = [messages()];
    await mount();
    expect(root.querySelector('input[type="password"]')).toBeNull();
    expect(root.textContent).not.toContain("Save");
    expect(root.textContent).toContain("Allow Mini to read Messages in System Settings.");
    await click("iMessage");
    expect(api.setChannel).toHaveBeenCalledWith("imessage", { enabled: true });
    // Nothing is stored for it, so removing it does not speak of a token.
    await click("Remove");
    expect(dialog().textContent).toContain("This disconnects every account and ends their conversations.");
    expect(dialog().textContent).not.toContain("token");
  });

  it("says what removing a channel deletes, in the platform's own words", async () => {
    channels = [ready(), slack({ hasToken: true, enabled: true, state: "on" })];
    await mount();
    await click("Remove", found(root.querySelector('[data-setting="channel-telegram"]'), "the Telegram card"));
    expect(dialog().textContent).toContain("This deletes the bot token from this computer, disconnects every account and ends their conversations.");
    await click("Cancel", dialog());
    await click("Remove", found(root.querySelector('[data-setting="channel-slack"]'), "the Slack card"));
    expect(dialog().textContent).toContain("This deletes the credentials from this computer, disconnects every account and ends their conversations.");
  });

  it("lists a platform that cannot run here with the reason and nothing to press", async () => {
    channels = [messages({ available: false, unavailableReason: "Needs macOS", hasToken: true }), telegram()];
    await mount();
    const card = found(root.querySelector('[data-setting="channel-imessage"]'), "the iMessage card");
    expect(card.textContent).toContain("iMessage");
    expect(card.textContent).toContain("Works only on a Mac.");
    expect(card.querySelectorAll("button, input").length).toBe(0);
    expect(card.textContent).not.toContain("Allow Mini to read Messages");
    // The other channels are untouched by it.
    expect(field("Bot token").type).toBe("password");
  });

  it("lets a channel that can no longer run here be turned off, emptied and removed, and never turned on", async () => {
    const since = new Date().toISOString();
    channels = [messages({ available: false, unavailableReason: "Full Disk Access was withdrawn", enabled: true, state: "error", accounts: [
      { id: "+15550100", name: "Vinny", state: "connected", since },
      { id: "+15550111", state: "pending", since },
    ] })];
    await mount();
    const card = found(root.querySelector('[data-setting="channel-imessage"]'), "the iMessage card");
    expect(found(card.querySelector('[role="note"]'), "the notice").textContent).toBe("Not available on this computer: Full Disk Access was withdrawn");
    // Nothing that would grant anything: no pairing, no Connect, no setup steps.
    expect([...card.querySelectorAll("button")].map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["iMessage", "Remove", "Don't connect", "Disconnect"]);
    expect(card.textContent).not.toContain("Allow Mini to read Messages");

    await click("Disconnect");
    expect(api.disconnectChannelAccount).toHaveBeenLastCalledWith("imessage", "+15550100");
    await click("Don't connect");
    expect(api.disconnectChannelAccount).toHaveBeenLastCalledWith("imessage", "+15550111");
    await click("iMessage");
    expect(api.setChannel).toHaveBeenLastCalledWith("imessage", { enabled: false });
    // Nothing is left on it now: the bare notice again, with no switch to turn it back on.
    expect(found(root.querySelector('[data-setting="channel-imessage"]'), "the iMessage card").querySelectorAll("button, input").length).toBe(0);
  });

  it("offers Remove for an unavailable channel that still holds a credential", async () => {
    channels = [ready({ available: false, unavailableReason: "Sign in to a portal first", enabled: false, state: "off" })];
    await mount();
    expect(root.textContent).toContain("Join an organisation first, in Settings › Accounts › Accounts and organisations.");
    expect((button("Telegram") as HTMLButtonElement).disabled).toBe(true);
    expect(root.querySelectorAll("input").length).toBe(0);
    await click("Remove");
    await click("Remove Telegram", dialog());
    expect(api.removeChannel).toHaveBeenCalledWith("telegram");
  });

  it("names an account's id as its platform does", async () => {
    channels = [messages({ enabled: true, state: "on", accounts: [
      { id: "+15550100", name: "Vinny", state: "pending", since: new Date().toISOString() },
      { id: "vinny@example.com", state: "connected", since: new Date().toISOString() },
    ] })];
    await mount();
    expect(root.textContent).toContain("Phone number or email +15550100");
    expect(root.textContent).toContain("Connect it only if this account is yours: its Phone number or email must match the one your bot sent you in the chat.");
    expect(root.textContent).toContain("Phone number or email vinny@example.com");
    expect(root.textContent).not.toContain("iMessage ID");
  });

  it("shows the callback URL and verify token of a platform that delivers by webhook", async () => {
    const webhook = { url: "https://portal.example/portal/v1/hooks/abc123", verifyToken: "whv_0123456789abcdef" };
    channels = [telegram({ id: "whatsapp", name: "WhatsApp", state: "on", hasToken: true, enabled: true, webhook })];
    await mount();
    expect(root.textContent).toContain("Give WhatsApp this callback URL and verify token");
    expect([...root.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual([webhook.url, webhook.verifyToken]);
    // Needed once: under a fold named for where they go, closed while the channel is on and open until then.
    const fold = root.querySelector('details[data-more="channel-whatsapp-webhook"]') as HTMLDetailsElement;
    expect(fold.querySelector("summary")?.textContent).toBe("What to paste into WhatsApp's settings");
    expect(fold.open).toBe(false);
    expect(fold.querySelectorAll("pre").length).toBe(2);
    channels = [telegram({ id: "whatsapp", name: "WhatsApp", state: "connecting", hasToken: true, enabled: true, webhook })];
    await changed();
    expect(root.querySelector<HTMLDetailsElement>('details[data-more="channel-whatsapp-webhook"]')?.open).toBe(true);
    // A platform with no webhook shows neither.
    channels = [ready()];
    await changed();
    expect(root.textContent).not.toContain("callback URL");
    expect(root.querySelectorAll("pre").length).toBe(0);
  });
});
