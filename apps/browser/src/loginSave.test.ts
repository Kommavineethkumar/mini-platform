import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./pages", async () => { const { signal } = await import("@preact/signals"); return { pages: signal({}), visible: signal(true), cover: signal(false), evalIn: vi.fn() }; });
vi.mock("./state", async () => { const { signal } = await import("@preact/signals"); return { activeTab: signal(null), tabs: signal({ tabs: [] }) }; });
vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(), set: vi.fn() }, call: vi.fn() } }));

const S = await import("./loginSave");
const PASSWORD = "typed-by-the-person";

describe("offer to save a login, live", () => {
  let tab: { id: string; url: string; agent?: boolean; private?: boolean } | null;
  let page: { wvId?: string; loading?: boolean; failed?: string } | undefined;
  let answer: unknown;
  let shown: boolean;
  let open: boolean;
  let now: number;
  let kv: Record<string, unknown>;
  let saved: unknown;
  const ask = vi.fn(async () => answer);
  const save = vi.fn(async (_login: { site: string; username: string; password: string }) => saved);
  const deps = (): import("./loginSave").LoginSaveDeps => ({
    tab: () => tab, page: () => page, shown: () => shown, ask, tabOpen: () => open, now: () => now,
    get: async (key: string) => kv[key], set: async (key: string, value: unknown) => { kv[key] = value; }, save,
  });
  const sentForm = (username = "ava", password = PASSWORD) => JSON.stringify({ filling: true, retyped: false, sent: { username, password } });
  const idle = JSON.stringify({ filling: false, retyped: false, sent: null });

  beforeEach(async () => {
    kv = {}; S.resetLoginSave(); ask.mockClear(); save.mockClear();
    tab = { id: "t1", url: "https://northwind.example/login" }; page = { wvId: "wv1", loading: false };
    answer = idle; shown = true; open = true; now = 1_000; saved = { status: "created", id: "vit_1" };
    await S.loadLoginSave(deps());
  });

  it("offers to save a login after a form with a password is submitted on a site with no saved login", async () => {
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toBeNull();
    answer = sentForm();
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toEqual({ tabId: "t1", host: "northwind.example", username: "ava", kind: "save" });
    expect(JSON.stringify(S.saveOffer.value)).not.toContain(PASSWORD);
  });

  it("saves through Vault when the person says so, and keeps nothing after the answer", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    expect(S.holdsPassword()).toBe(true);
    await expect(S.acceptSave(deps())).resolves.toBe("created");
    expect(save).toHaveBeenCalledWith({ site: "northwind.example", username: "ava", password: PASSWORD });
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
    expect(JSON.stringify(kv)).not.toContain(PASSWORD);
    // A second press has nothing left to send.
    await expect(S.acceptSave(deps())).resolves.toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("offers to update when the password differs: the next typed sign-in for a login Vault holds is an update, and Vault says whether it changed", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    await S.acceptSave(deps());
    answer = sentForm("ava", "a-new-password");
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toMatchObject({ kind: "update", username: "ava" });
    saved = { status: "updated", id: "vit_1" };
    await expect(S.acceptSave(deps())).resolves.toBe("updated");
    expect(save).toHaveBeenLastCalledWith({ site: "northwind.example", username: "ava", password: "a-new-password" });
    // What the Browser remembers is the site and the name only, and it survives a restart.
    expect(JSON.stringify(kv)).not.toContain("a-new-password");
    S.resetLoginSave();
    await S.loadLoginSave(deps());
    answer = sentForm("ava", "third");
    await S.checkSubmit(deps());
    expect(S.saveOffer.value?.kind).toBe("update");
  });

  it("never offers on a site marked never, does not ask its pages, and offers again once that is taken back", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    await S.neverSave(deps());
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
    expect(S.neverSites.value).toEqual(["northwind.example"]);
    ask.mockClear();
    await S.checkSubmit(deps());
    expect(ask).not.toHaveBeenCalled();
    expect(S.saveOffer.value).toBeNull();
    S.resetLoginSave();
    await S.loadLoginSave(deps());
    await S.checkSubmit(deps());
    expect(ask).not.toHaveBeenCalled();
    await S.offerSaveAgain("northwind.example", deps());
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).not.toBeNull();
  });

  it("never offers in a private tab: the page is not asked, so nothing typed there is read", async () => {
    tab = { id: "t1", url: "https://northwind.example/login", private: true };
    answer = sentForm();
    await S.checkSubmit(deps());
    expect(ask).not.toHaveBeenCalled();
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });

  it("asks nothing of an agent's tab or while the Browser is not on screen", async () => {
    tab = { id: "t1", url: "https://northwind.example/login", agent: true };
    answer = sentForm();
    await S.checkSubmit(deps());
    tab = { id: "t1", url: "https://northwind.example/login" }; shown = false;
    await S.checkSubmit(deps());
    expect(ask).not.toHaveBeenCalled();
    expect(S.saveOffer.value).toBeNull();
  });

  it("Not now forgets the password and the offer", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    S.declineSave();
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
    await expect(S.acceptSave(deps())).resolves.toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("forgets an unanswered offer after a few minutes, and when its tab closes", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    answer = idle; now += S.SAVE_OFFER_TTL_MS - 1;
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).not.toBeNull();
    now += 2;
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);

    answer = sentForm();
    await S.checkSubmit(deps());
    open = false; tab = { id: "t2", url: "https://other.example/" }; answer = idle;
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });

  it("keeps the offer while the sign-in moves the tab to another page", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    tab = { id: "t1", url: "https://app.northwind.example/home" }; page = { wvId: "wv1", loading: false }; answer = idle;
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toMatchObject({ tabId: "t1", host: "northwind.example" });
  });

  it("takes the offer back when the person goes on typing the password", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    answer = JSON.stringify({ filling: true, retyped: true, sent: null });
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });

  it("takes a form from a page that is already leaving while the tab is still on that site", async () => {
    await S.checkSubmit(deps());
    tab = { id: "t1", url: "https://northwind.example/session" }; page = { wvId: "wv1", loading: true }; answer = sentForm();
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toMatchObject({ host: "northwind.example" });
  });

  it("drops a sent form when the tab's address already names another site: the page is never trusted to say where it is", async () => {
    await S.checkSubmit(deps());
    tab = { id: "t1", url: "https://elsewhere.example/after" }; page = { wvId: "wv1", loading: true }; answer = sentForm();
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });

  it("drops a sent form from a page it never saw sitting still", async () => {
    page = { wvId: "wv1", loading: true }; answer = sentForm();
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });

  it("drops an answer that arrives after the person moved to another tab", async () => {
    answer = sentForm();
    ask.mockImplementationOnce(async () => { tab = { id: "t2", url: "https://other.example/" }; return answer; });
    await S.checkSubmit(deps());
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });

  it("keeps the offer when Vault could not be reached, so the person can try again, and forgets it when they said no to Mini's question", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    save.mockRejectedValueOnce(Object.assign(new Error("the vault is locked"), { code: "forbidden" }));
    await expect(S.acceptSave(deps())).rejects.toThrow("the vault is locked");
    expect(S.saveOffer.value).not.toBeNull();
    save.mockRejectedValueOnce(Object.assign(new Error("The request was denied."), { code: "request_denied" }));
    await expect(S.acceptSave(deps())).rejects.toThrow("The request was denied.");
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });

  it("does not take an answer Vault did not give for a save", async () => {
    answer = sentForm();
    await S.checkSubmit(deps());
    saved = { status: "weird" };
    await expect(S.acceptSave(deps())).rejects.toThrow("Vault did not say whether the login was saved.");
  });

  it("asks no page until the never list has been read", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const ticks: (() => void)[] = [];
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const stop = S.startLoginSave({ ...deps(), get: async (key: string) => { await gate; return kv[key]; } }, (fn) => { ticks.push(fn); return () => {}; });
    for (let i = 0; i < S.SAVE_IDLE_TICKS * 2; i++) { for (const fn of ticks) fn(); await settle(); }
    expect(ask).not.toHaveBeenCalled();
    release();
    await settle();
    for (let i = 0; i < S.SAVE_IDLE_TICKS; i++) { for (const fn of ticks) fn(); await settle(); }
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
  });

  it("looks more often while a password is being typed, and stops when told to", async () => {
    const ticks: (() => void)[] = [];
    const stop = S.startLoginSave(deps(), (fn) => { ticks.push(fn); return () => { ticks.length = 0; }; });
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const tick = () => { for (const fn of ticks.slice(0, 1)) fn(); };
    // Nothing is asked before the never list is read.
    tick();
    expect(ask).not.toHaveBeenCalled();
    await settle();
    for (let i = 0; i < S.SAVE_IDLE_TICKS * 2; i++) { tick(); await settle(); }
    expect(ask).toHaveBeenCalledTimes(2);
    answer = JSON.stringify({ filling: true, retyped: true, sent: null });
    ask.mockClear();
    for (let i = 0; i < S.SAVE_IDLE_TICKS; i++) { tick(); await settle(); }
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockClear();
    for (let i = 0; i < 4; i++) { tick(); await settle(); }
    expect(ask).toHaveBeenCalledTimes(4);
    answer = sentForm();
    tick(); await settle();
    expect(S.saveOffer.value).not.toBeNull();
    stop();
    expect(S.saveOffer.value).toBeNull();
    expect(S.holdsPassword()).toBe(false);
  });
});
