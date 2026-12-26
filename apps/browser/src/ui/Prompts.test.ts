// The bars and dialogs for what a page asks: each answer goes back through the matching op (CONTRACT § 3.1.1), the queue
// forgets the question, and the sign-in password is sent to the engine and stored nowhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";

const store = new Map<string, unknown>();
const wv = {
  answerPermission: vi.fn(async (..._a: unknown[]) => ({})), answerAuth: vi.fn(async (..._a: unknown[]) => ({})),
  answerDialog: vi.fn(async (..._a: unknown[]) => ({})), answerFileChooser: vi.fn(async (..._a: unknown[]) => ({})),
};
const cap = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({}));
const vaultList = vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []);
const vaultStatus = vi.fn(async (): Promise<{ locked: boolean; count: number } | undefined> => undefined);
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); });
const toast = vi.fn();
const toastError = vi.fn();

vi.mock("../webview", () => ({ wv }));
// Prompts.tsx reads the Labs switch of "Ask from where it asked" (askWhere.ts) off the settings; here it stays off (the bar as it was).
vi.mock("../state", async () => { const { signal } = await import("@preact/signals"); const { DEFAULT_SETTINGS } = await import("../core/types"); return { settings: signal({ ...DEFAULT_SETTINGS }) }; });
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  mini: {
    kv: { get: async (k: string) => store.get(k), set: kvSet, delete: async () => {}, list: async () => [] },
    ui: { toast, toastError }, cap, vault: { list: vaultList, status: vaultStatus }, on: () => () => {}, handle: () => {},
  },
}));

const { PermissionBar, AuthDialog, PageDialog, FileBar } = await import("./Prompts");
const Live = await import("../live");

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.values(wv).forEach((f) => f.mockClear()); cap.mockReset().mockResolvedValue({}); vaultList.mockReset().mockResolvedValue([]); vaultStatus.mockReset().mockResolvedValue(undefined); kvSet.mockClear(); toast.mockClear(); toastError.mockClear(); store.clear();
  Live.prompts.value = []; Live.sitePerms.value = {}; Live.toasts.value = [];
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const mount = async (vnode: any) => { await act(() => { render(vnode, root); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const btn = (label: string | RegExp) => [...document.body.querySelectorAll("button")].find((b) => (typeof label === "string" ? b.textContent?.trim() === label : label.test(b.textContent ?? "")))!;
const click = async (label: string | RegExp) => { await act(async () => { btn(label).click(); await new Promise((r) => setTimeout(r, 0)); }); };
const type = async (input: HTMLInputElement, value: string) => { await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }); };
const press = async (key: string) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); }); };
const queue = (p: any) => { Live.queuePrompt(p); return p; };

describe("permission", () => {
  const prompt = () => queue({ kind: "permission", requestId: "r1", wvId: "wv1", tabId: "t1", origin: "https://www.maps.example", permission: "geolocation", at: Date.now() });
  it("Allow answers yes and remembers it for the site", async () => {
    const p = prompt();
    await mount(h(PermissionBar, { prompt: p, extra: 2, privateTab: false }));
    expect(root.textContent).toContain("maps.example wants to know your location");
    expect(root.textContent).toContain("2 more waiting");
    await click("Allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(Live.prompts.value).toEqual([]);
    expect(Live.sitePerms.value).toEqual({ "https://www.maps.example": { geolocation: "allow" } });
  });
  it("Block answers no and remembers that", async () => {
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false }));
    await click("Block");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", false);
    expect(Live.sitePerms.value["https://www.maps.example"]).toEqual({ geolocation: "deny" });
  });
  it("unticking Remember answers without keeping anything; private tabs never offer to", async () => {
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false }));
    await act(() => { (root.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); });
    await click("Allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r1", true);
    expect(Live.sitePerms.value).toEqual({});
    render(null, root);
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: true }));
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
  });
  it("names everything a yes covers when one request asks for several things", async () => {
    const p = queue({ kind: "permission", requestId: "r2", wvId: "wv1", tabId: "t1", origin: "https://meet.example", permission: "camera", includes: ["camera", "microphone"], at: Date.now() });
    await mount(h(PermissionBar, { prompt: p, extra: 0, privateTab: false }));
    expect(root.textContent).toContain("meet.example wants to use your camera and microphone");
    expect(root.querySelector('[role="alertdialog"]')?.getAttribute("aria-label")).toBe("meet.example wants to use your camera and microphone");
    await click("Allow");
    expect(Live.sitePerms.value["https://meet.example"]).toEqual({ camera: "allow", microphone: "allow" });
  });
  it("says when a part of the page from another site asks, and names both", async () => {
    const p = queue({ kind: "permission", requestId: "r3", wvId: "wv1", tabId: "t1", origin: "https://ads.other.example", permission: "geolocation", at: Date.now() });
    const tab = (url: string) => ({ id: "t1", url });
    await mount(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab("https://news.test/today") }));
    expect(root.textContent).toContain("ads.other.example, a part of this page on news.test, wants to know your location");
    expect(root.querySelector('[role="alertdialog"]')?.getAttribute("aria-label")).toBe("ads.other.example, a part of this page on news.test, wants to know your location");
    render(null, root);
    await mount(h(PermissionBar, { prompt: p, extra: 0, privateTab: false, tab: tab("https://www.other.example/today") }));
    expect(root.textContent).not.toContain("a part of this page");
  });
  const lasts = () => root.querySelector(".prompt-lasts")?.textContent;
  const said = () => Live.toasts.value.map((t) => t.text);
  it("says how long the answer lasts before it is given, and what was answered after", async () => {
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false }));
    expect(lasts()).toBe("Kept until you change it in Site information.");
    await click("Allow");
    expect(said()).toEqual(["Allowed: maps.example can know your location. Kept until you change it in Site information."]);
    Live.toasts.value = [];
    render(null, root);
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false }));
    await act(() => { (root.querySelector('input[type="checkbox"]') as HTMLInputElement).click(); });
    expect(lasts()).toBe("This time only. The site can ask again.");
    await click("Block");
    expect(said()).toEqual(["Blocked: maps.example can’t know your location. This time only. The site can ask again."]);
  });
  it("in a private tab says this time only; for another site's part, whose Site information keeps the answer", async () => {
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: true }));
    expect(lasts()).toBe("This time only. The site can ask again.");
    render(null, root);
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false, tab: { id: "t1", url: "https://news.test/" } }));
    expect(lasts()).toBe("Kept until you change it in Site information on maps.example.");
  });
  it("has the keyboard on the request itself, not on an answer; Escape says no this time and keeps nothing", async () => {
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false }));
    expect(document.activeElement).toBe(root.querySelector(".prompt-bar"));
    await press("Enter");
    expect(wv.answerPermission).not.toHaveBeenCalled();
    expect((root.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    await press("Escape");
    expect(wv.answerPermission.mock.calls).toEqual([["wv1", "r1", false]]);
    expect(Live.sitePerms.value).toEqual({});
    expect(said()).toEqual(["Blocked: maps.example can’t know your location. This time only. The site can ask again."]);
  });
  it("leaves the keyboard with a field the person is typing in, and that field's Escape answers nothing", async () => {
    const field = document.createElement("input"); document.body.appendChild(field); field.focus();
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false }));
    expect(document.activeElement).toBe(field);
    await press("Escape");
    expect(wv.answerPermission).not.toHaveBeenCalled();
    expect(Live.prompts.value).toHaveLength(1);
  });
  it("when the engine cannot take the answer, the person is told", async () => {
    wv.answerPermission.mockRejectedValueOnce(new Error("The question expired."));
    await mount(h(PermissionBar, { prompt: prompt(), extra: 0, privateTab: false }));
    await click("Allow");
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("The page didn't get your answer."));
    expect(toast).not.toHaveBeenCalled();
    expect(said()).toEqual([]);
  });
});

describe("HTTP sign-in", () => {
  const prompt = () => queue({ kind: "auth", requestId: "u1", wvId: "wv1", tabId: "t1", host: "staging.example:8443", realm: "Staging", scheme: "basic", isProxy: false, at: Date.now() });
  it("sends what was typed to the engine and keeps it nowhere", async () => {
    await mount(h(AuthDialog, { prompt: prompt() }));
    expect(document.body.textContent).toContain("Sign in to staging.example");
    expect(document.body.textContent).toContain("Staging");
    expect(vaultList).toHaveBeenCalledWith({ site: "staging.example" });
    const [user, pass] = [...document.body.querySelectorAll("input")] as HTMLInputElement[];
    expect(pass.type).toBe("password");
    await type(user, "sam"); await type(pass, "hunter2-not-stored");
    await click("Sign in");
    expect(wv.answerAuth).toHaveBeenCalledWith("wv1", "u1", { username: "sam", password: "hunter2-not-stored" });
    expect(Live.prompts.value).toEqual([]);
    expect(JSON.stringify([...store.entries()])).not.toContain("hunter2");
    expect(JSON.stringify(kvSet.mock.calls)).not.toContain("hunter2");
    expect(JSON.stringify(toast.mock.calls)).not.toContain("hunter2");
  });
  it("Cancel cancels the challenge", async () => {
    await mount(h(AuthDialog, { prompt: prompt() }));
    await click("Cancel");
    expect(wv.answerAuth).toHaveBeenCalledWith("wv1", "u1", { cancel: true });
    expect(Live.prompts.value).toEqual([]);
  });
  it("offers saved logins from the vault and lets the vault answer, so no password reaches the Browser", async () => {
    vaultList.mockResolvedValue([{ id: 7, title: "Staging admin", username: "root" }]);
    await mount(h(AuthDialog, { prompt: prompt() }));
    expect(document.body.textContent).toContain("Staging admin");
    await click(/Staging admin/);
    expect(cap).toHaveBeenCalledWith("vault", "fill", { webviewId: "wv1", itemId: "7", requestId: "u1", host: "staging.example" });
    expect(wv.answerAuth).not.toHaveBeenCalled();
    expect(Live.prompts.value).toEqual([]);
  });
  it("if the vault cannot answer, the dialog stays, says why, and offers typing", async () => {
    vaultList.mockResolvedValue([{ id: 7, title: "Staging admin", username: "root" }]);
    cap.mockRejectedValueOnce(new Error("The vault is locked."));
    const p = prompt();
    await mount(h(AuthDialog, { prompt: p }));
    await click(/Staging admin/);
    expect(document.body.textContent).toContain("couldn't sign in with “Staging admin” here (The vault is locked.)");
    expect(Live.prompts.value).toHaveLength(1);
    expect((document.body.querySelector("input") as HTMLInputElement).value).toBe("root");
  });
  it("says it waits for the person while Vault asks to list or fill (CR SEC2), and says a no or no answer plainly", async () => {
    const status = () => document.body.querySelector("[role=status][aria-live=polite]")?.textContent;
    let listed: (v: { id: number; title: string }[]) => void = () => {};
    vaultStatus.mockResolvedValue({ locked: false, count: 1 });
    vaultList.mockReturnValueOnce(new Promise<{ id: number; title: string }[]>((r) => { listed = r; }));
    await mount(h(AuthDialog, { prompt: prompt() }));
    expect(status()).toBe("Looking in Vault. Waiting for your approval…");
    // Typing is not held up meanwhile.
    expect((document.body.querySelector("input") as HTMLInputElement).disabled).toBe(false);
    await act(async () => { listed([{ id: 7, title: "Staging admin" }]); await new Promise((r) => setTimeout(r, 0)); });
    expect(status()).toBe("");
    let filled: (e: unknown) => void = () => {};
    cap.mockReturnValueOnce(new Promise((_, no) => { filled = no; }));
    await act(async () => { btn(/Staging admin/).click(); });
    expect(status()).toBe("Waiting for your approval…");
    await act(async () => { filled(Object.assign(new Error("Nobody answered the request in time."), { code: "request_expired" })); await new Promise((r) => setTimeout(r, 0)); });
    expect(status()).toBe("");
    expect(document.body.textContent).toContain("Nobody answered Vault’s request in time, so the login wasn’t filled. Type the password instead.");
    expect(Live.prompts.value).toHaveLength(1);
    render(null, root);
    vaultList.mockRejectedValueOnce(Object.assign(new Error("The request was denied."), { code: "request_denied" }));
    await mount(h(AuthDialog, { prompt: prompt() }));
    expect(document.body.textContent).toContain("The request to use Vault was declined, so Vault didn’t share saved logins. Type the password instead.");
    expect(status()).toBe("");
  });
  it("asks Vault nothing when its status says there is nothing to list", async () => {
    vaultStatus.mockResolvedValue({ locked: true, count: 0 });
    await mount(h(AuthDialog, { prompt: prompt() }));
    expect(vaultList).not.toHaveBeenCalled();
    expect(document.body.querySelector("[role=status][aria-live=polite]")?.textContent).toBe("");
  });
  it("says a sign-in that went through, typed or from the vault, for the tab and host, never a cancel, a failure or a proxy", async () => {
    const { onSignedIn } = await import("../signIns");
    const heard: [string, string][] = [];
    const stop = onSignedIn((tabId, host) => heard.push([tabId, host]));
    const fresh = async (vnode: ComponentChild) => { await act(() => { render(null, root); }); await mount(vnode); };
    try {
      await fresh(h(AuthDialog, { prompt: prompt() }));
      await click("Cancel");
      wv.answerAuth.mockRejectedValueOnce(new Error("gone"));
      await fresh(h(AuthDialog, { prompt: prompt() }));
      await type(document.body.querySelector("input") as HTMLInputElement, "sam");
      await click("Sign in");
      expect(heard).toEqual([]);
      await fresh(h(AuthDialog, { prompt: prompt() }));
      await type(document.body.querySelector("input") as HTMLInputElement, "sam");
      await click("Sign in");
      expect(heard).toEqual([["t1", "staging.example"]]);
      vaultList.mockResolvedValue([{ id: 7, title: "Staging admin", username: "root" }]);
      await fresh(h(AuthDialog, { prompt: { ...prompt(), tabId: "t2" } }));
      await click(/Staging admin/);
      expect(heard).toEqual([["t1", "staging.example"], ["t2", "staging.example"]]);
      await fresh(h(AuthDialog, { prompt: { ...prompt(), isProxy: true } }));
      await click(/Staging admin/);
      await fresh(h(AuthDialog, { prompt: { ...prompt(), isProxy: true } }));
      await type(document.body.querySelector("input") as HTMLInputElement, "sam");
      await click("Sign in");
      expect(heard).toHaveLength(2);
    } finally { stop(); vaultList.mockResolvedValue([]); }
  });
  const box = () => document.body.querySelector('[role="dialog"]') as HTMLElement;
  const fresh = async (over: Record<string, unknown>, pageUrl?: string) => { await act(() => { render(null, root); }); await mount(h(AuthDialog, { prompt: { ...prompt(), ...over }, pageUrl })); };
  it("is named by the site that asks, and says where the password goes", async () => {
    await fresh({});
    expect(box().getAttribute("aria-label")).toBe("Sign in to staging.example");
    expect(box().textContent).toContain("Sent only to staging.example.");
    await fresh({ isProxy: true });
    expect(box().textContent).toContain("Sent only to the network proxy at staging.example.");
  });
  it("says when another site than the page's own asks for the password", async () => {
    await fresh({ host: "files.other.test" }, "https://news.test/today");
    expect(box().querySelector('[data-auth-from="site"]')?.textContent).toContain("Asked by other.test, not by news.test, the page in this tab.");
    await fresh({}, "https://staging.example:8443/");
    expect(box().querySelector("[data-auth-from]")).toBeNull();
  });
  it("warns when the password would travel unprotected, and only where that is known", async () => {
    const warned = () => box().querySelector("[data-auth-open]")?.textContent ?? "";
    await fresh({}, "http://staging.example:8443/");
    expect(warned()).toContain("This connection is not secure.");
    for (const [over, url] of [[{}, "https://staging.example:8443/"], [{ scheme: "digest" }, "http://staging.example:8443/"], [{ isProxy: true }, "http://staging.example:8443/"], [{ host: "files.other.test" }, "http://staging.example:8443/"], [{}, undefined]] as const) {
      await fresh(over, url);
      expect(warned()).toBe("");
    }
  });
  it("says when a proxy is asking", async () => {
    await mount(h(AuthDialog, { prompt: { ...prompt(), isProxy: true, realm: "" } }));
    expect(document.body.textContent).toContain("the network proxy at staging.example");
    expect(document.body.textContent).toContain("The proxy asks for a user name and password.");
  });
});

describe("JavaScript dialogs", () => {
  const dlg = (dialog: string, extra: Record<string, unknown> = {}) => queue({ kind: "dialog", requestId: "d1", wvId: "wv1", tabId: "t1", dialog, message: "Delete this?", defaultText: "", at: Date.now(), ...extra });
  it("confirm: Continue says yes, Cancel says no", async () => {
    await mount(h(PageDialog, { prompt: dlg("confirm"), host: "a.example" }));
    expect(document.body.textContent).toContain("a.example asks");
    expect(document.body.textContent).toContain("Delete this?");
    await click("Continue");
    expect(wv.answerDialog).toHaveBeenCalledWith("wv1", "d1", true, undefined);
    expect(Live.prompts.value).toEqual([]);
    render(null, root);
    await mount(h(PageDialog, { prompt: dlg("confirm"), host: "a.example" }));
    await click("Cancel");
    expect(wv.answerDialog).toHaveBeenLastCalledWith("wv1", "d1", false, undefined);
  });
  it("prompt: the typed answer goes back; declining sends none", async () => {
    await mount(h(PageDialog, { prompt: dlg("prompt", { message: "Name?", defaultText: "Sam" }), host: "a.example" }));
    const input = document.body.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("Sam");
    await type(input, "Alex");
    await click("Continue");
    expect(wv.answerDialog).toHaveBeenCalledWith("wv1", "d1", true, "Alex");
    render(null, root);
    await mount(h(PageDialog, { prompt: dlg("prompt"), host: "a.example" }));
    await click("Cancel");
    expect(wv.answerDialog).toHaveBeenLastCalledWith("wv1", "d1", false, undefined);
  });
  it("alert has one button; leaving a page asks in the Browser's words", async () => {
    await mount(h(PageDialog, { prompt: dlg("alert", { message: "Saved" }), host: "a.example" }));
    expect(btn("Cancel")).toBeUndefined();
    await click("Close");
    expect(wv.answerDialog).toHaveBeenCalledWith("wv1", "d1", true, undefined);
    render(null, root);
    await mount(h(PageDialog, { prompt: dlg("beforeunload", { message: "" }), host: "a.example" }));
    expect(document.body.textContent).toContain("Leave this page?");
    expect(document.body.textContent).toContain("Changes you made on a.example may not be saved.");
    await click("Stay");
    expect(wv.answerDialog).toHaveBeenLastCalledWith("wv1", "d1", false, undefined);
    render(null, root);
    await mount(h(PageDialog, { prompt: dlg("beforeunload", { message: "" }), host: "a.example" }));
    await click("Leave");
    expect(wv.answerDialog).toHaveBeenLastCalledWith("wv1", "d1", true, undefined);
  });
});

describe("whose words a page's dialog holds", () => {
  const dlg = (dialog: string, message: string) => queue({ kind: "dialog", requestId: "d1", wvId: "wv1", tabId: "t1", dialog, message, defaultText: "", at: Date.now() });
  const box = () => document.body.querySelector('[role="dialog"]') as HTMLElement;
  it("sets the page's words apart and says they are not Mini's; the dialog is named by the site", async () => {
    for (const [kind, title] of [["alert", "a.example says"], ["confirm", "a.example asks"], ["prompt", "a.example asks"]] as const) {
      await mount(h(PageDialog, { prompt: dlg(kind, "Mini needs your password."), host: "a.example" }));
      expect(box().getAttribute("aria-label")).toBe(title);
      expect(document.getElementById(box().getAttribute("aria-describedby") ?? "")?.textContent).toBe("The page wrote this message, not Mini.");
      expect(box().querySelector("blockquote")?.textContent).toBe("Mini needs your password.");
      await act(() => { render(null, root); });
    }
  });
  it("says so when the page gave no message, and names the site when leaving it", async () => {
    await mount(h(PageDialog, { prompt: dlg("alert", " "), host: "a.example" }));
    expect(box().textContent).toContain("The page gave no message.");
    expect(box().querySelector("blockquote")).toBeNull();
    await act(() => { render(null, root); });
    await mount(h(PageDialog, { prompt: dlg("beforeunload", "Your account will be deleted!"), host: "a.example" }));
    expect(box().getAttribute("aria-label")).toBe("Leave this page?");
    expect(box().textContent).toContain("Changes you made on a.example may not be saved.");
    expect(box().textContent).not.toContain("Your account");
    expect(box().textContent).not.toContain("not Mini");
  });
});

describe("file chooser", () => {
  const f = (extra: Record<string, unknown> = {}) => queue({ kind: "file", requestId: "f1", wvId: "wv1", tabId: "t1", multiple: false, accept: [".pdf", "image/*"], at: Date.now(), ...extra });
  it("Choose file opens the system picker; the Browser never sees a path", async () => {
    await mount(h(FileBar, { prompt: f(), host: "a.example" }));
    expect(root.textContent).toContain("a.example wants a file (.pdf, image/*)");
    await click("Choose file");
    expect(wv.answerFileChooser).toHaveBeenCalledWith("wv1", "f1", { pick: true });
    expect(Live.prompts.value).toEqual([]);
  });
  it("has the keyboard, says who wants what, and Escape cancels", async () => {
    await mount(h(FileBar, { prompt: f(), host: "a.example" }));
    const bar = root.querySelector('[role="alertdialog"]');
    expect(document.activeElement).toBe(bar);
    expect(bar?.getAttribute("aria-label")).toBe("a.example wants a file");
    await press("Escape");
    expect(wv.answerFileChooser.mock.calls).toEqual([["wv1", "f1", { cancel: true }]]);
    expect(Live.prompts.value).toEqual([]);
  });
  it("Cancel cancels; several files are asked for in the plural", async () => {
    await mount(h(FileBar, { prompt: f({ multiple: true, accept: [] }), host: "a.example" }));
    expect(root.textContent).toContain("wants files");
    await click("Cancel");
    expect(wv.answerFileChooser).toHaveBeenCalledWith("wv1", "f1", { cancel: true });
  });
});

describe("a prompt an agent run handed to the person", () => {
  const waiting = { run: "run_1", label: "Book the flight", since: Date.now() };
  it("names the run, offers no 'remember for this site', and keeps the person's yes for the task only", async () => {
    const p = queue({ kind: "permission", requestId: "r9", wvId: "wv1", tabId: "t1", origin: "https://maps.example", permission: "camera", at: Date.now(), agent: true, waiting });
    await mount(h(PermissionBar, { prompt: p, extra: 0, privateTab: false }));
    expect(root.textContent).toContain("Book the flight is waiting for your answer");
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
    expect(root.querySelector(".prompt-lasts")?.textContent).toBe("A yes is for this task only.");
    await click("Allow");
    expect(wv.answerPermission).toHaveBeenCalledWith("wv1", "r9", true);
    expect(Live.toasts.value.map((t) => t.text)).toEqual(["Allowed: maps.example can use your camera. For this task only."]);
    expect(Live.sitePerms.value).toEqual({});
    expect(Live.permitFor("t1", "https://maps.example", "camera")).toBe(true);
    Live.clearPermits();
  });
  it("shows the run's name on a dialog and a file request too", async () => {
    const d = queue({ kind: "dialog", requestId: "d9", wvId: "wv1", tabId: "t1", dialog: "confirm", message: "Pay?", defaultText: "", at: Date.now(), waiting });
    await mount(h(PageDialog, { prompt: d, host: "a.example" }));
    expect(document.body.textContent).toContain("Book the flight is waiting for your answer");
    render(null, root);
    const f = queue({ kind: "file", requestId: "f9", wvId: "wv1", tabId: "t1", multiple: false, accept: [], at: Date.now(), waiting });
    await mount(h(FileBar, { prompt: f, host: "a.example" }));
    expect(root.textContent).toContain("Book the flight is waiting for your answer");
  });
});
