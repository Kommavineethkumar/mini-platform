import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./pages", async () => { const { signal } = await import("@preact/signals"); return { pages: signal({}), visible: signal(true), cover: signal(false), evalIn: vi.fn() }; });
vi.mock("./state", async () => { const { signal } = await import("@preact/signals"); return { activeTab: signal(null) }; });

const L = await import("./loginOffer");

describe("login offer, live (BRW-31)", () => {
  let tab: { id: string; url: string; agent?: boolean } | null;
  let answer: unknown;
  let shown: boolean;
  const ask = vi.fn(async () => answer);
  const deps = () => ({ tab: () => tab, page: () => ({ wvId: "wv1", loading: false }), shown: () => shown, ask });
  beforeEach(() => {
    L.resetLoginOffer(); ask.mockClear();
    tab = { id: "t1", url: "https://northwind.example/login" }; answer = "username"; shown = true;
  });

  it("offers while a sign-in field has focus and takes it back when focus leaves", async () => {
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).toMatchObject({ tabId: "t1", host: "northwind.example", field: "username" });
    answer = null;
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).toBeNull();
  });

  it("asks nothing of an agent's tab or while the Browser is not on screen", async () => {
    tab = tab && { ...tab, agent: true };
    await L.checkLoginField(deps());
    tab = { id: "t1", url: "https://northwind.example/login" }; shown = false;
    await L.checkLoginField(deps());
    expect(ask).not.toHaveBeenCalled();
    expect(L.loginOffer.value).toBeNull();
  });

  it("ignores what a page answers other than the field kind, and a page that throws", async () => {
    answer = "my password";
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).toBeNull();
    ask.mockRejectedValueOnce(new Error("gone"));
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).toBeNull();
  });

  it("Not now holds for that page of that tab", async () => {
    await L.checkLoginField(deps());
    L.dismissLoginOffer();
    expect(L.loginOffer.value).toBeNull();
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).toBeNull();
    tab = { id: "t1", url: "https://northwind.example/login/again" };
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).not.toBeNull();
  });

  it("drops an answer for a tab that is no longer in front", async () => {
    ask.mockImplementationOnce(async () => { tab = { id: "t2", url: "https://other.example/" }; return "password"; });
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).toBeNull();
  });

  it("keeps the offer while its list is open", async () => {
    await L.checkLoginField(deps());
    const release = L.holdLoginOffer();
    answer = null;
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).not.toBeNull();
    release(); release();
    await L.checkLoginField(deps());
    expect(L.loginOffer.value).toBeNull();
  });

  it("polls on a timer and clears the offer when stopped", async () => {
    let fire = () => {};
    const stopTimer = vi.fn();
    const stop = L.startLoginOffer(deps(), (fn) => { fire = fn; return stopTimer; });
    fire();
    await vi.waitFor(() => expect(L.loginOffer.value).not.toBeNull());
    stop();
    expect(stopTimer).toHaveBeenCalled();
    expect(L.loginOffer.value).toBeNull();
  });
});
