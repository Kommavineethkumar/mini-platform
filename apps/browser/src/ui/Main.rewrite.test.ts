// The web, rewritten for you (Labs): with the Browser's switch on, Reader offers "Rewrite for me"; the rewrite stands in front
// of the article with the original one press away, and leaving Reader forgets it. A private tab is never rewritten. With the
// switch off, Reader is exactly as before.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { activeTab, boot, dispatch, settings } from "../state";
import { ensurePage, fetchArticle, pages } from "../pages";
import { modelMissing, resetRewritesForTest, rewrites } from "../rewrite";
import { toasts } from "../live";

vi.mock("../pages", async (orig) => ({ ...await orig<typeof import("../pages")>(), fetchArticle: vi.fn() }));

const A = "https://rewrite-main-fixture.invalid/pasta";
const article = () => ({
  url: A, title: "Tomato pasta", text: "", byline: "", siteName: "", words: 500, minutes: 2,
  blocks: [
    { t: "p" as const, text: "Heat the oven to 160 °C. Roast the tomatoes with garlic and oil for 55 minutes." },
    { t: "p" as const, text: "My grandmother made this every summer in Puglia. The whole family ate it on the terrace." },
  ],
});
let root: HTMLElement;
let tabId: string;
let sequence = 0;
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const byText = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = (b: HTMLButtonElement | null | undefined) => act(async () => { if (!b) throw new Error("button not there"); b.click(); });

async function openTab(isPrivate: boolean) {
  tabId = `rewrite-test-${++sequence}`;
  await act(async () => { await dispatch({ type: "open", id: tabId, url: A, private: isPrivate, agent: false, activate: true, now: Date.now() }); });
  const tab = activeTab.peek();
  if (tab?.id !== tabId) throw new Error("Expected the new Reader tab to be active");
  await act(async () => { await ensurePage(tab); });
  await act(async () => { pages.value = { ...pages.peek(), [tabId]: { ...pages.peek()[tabId], loading: false, loadStart: 10 } }; });
  vi.mocked(fetchArticle).mockResolvedValueOnce(article());
  // Reader mode waits behind "More…" in the More menu; the bar only shows "Leave reader mode" while Reader is on.
  await press(button("More"));
  await press([...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find((b) => b.textContent?.includes("More…")));
  await press([...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find((b) => b.textContent?.includes("Reader mode")));
  await vi.waitFor(() => expect(root.textContent).toContain("My grandmother"));
}

beforeEach(async () => {
  vi.mocked(fetchArticle).mockReset();
  resetRewritesForTest();
  await init(); await boot({ wipePrivate: false });
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); });
});
afterEach(() => { render(null, root); root.remove(); settings.value = { ...settings.peek(), labsRewrite: false }; resetRewritesForTest(); vi.restoreAllMocks(); });

it("offers nothing with the switch off", async () => {
  await openTab(false);
  expect(byText("Rewrite for me")).toBeUndefined();
  expect(root.querySelector(".rw-entry")).toBeNull();
});

it("opens the rewrite over Reader, shows the original in one press, and forgets it on leaving Reader", async () => {
  settings.value = { ...settings.peek(), labsRewrite: true };
  const condense = vi.spyOn(mini.condense, "text").mockResolvedValue({ text: "Heat the oven to 160 °C.", level: "short", words: 6, sourceWords: 30, unchanged: false });
  await openTab(false);
  await press(byText("Rewrite for me"));
  await vi.waitFor(() => expect(root.querySelector(".reader.rw")).not.toBeNull());
  expect(root.querySelector(".reader-in")).toBeNull();
  expect(condense).not.toHaveBeenCalled();
  await press(byText("Rewrite"));
  await vi.waitFor(() => expect(root.querySelector(".rw-out .rw-mark")?.textContent).toBe("¶1"));
  expect(condense).toHaveBeenCalledTimes(1);
  await press(byText("Show original"));
  expect(root.querySelector(".reader.rw")).toBeNull();
  expect(root.querySelector(".reader-in")?.textContent).toContain("My grandmother");
  await press(byText("Show rewrite"));
  await vi.waitFor(() => expect(root.querySelector(".rw-out")).not.toBeNull());
  await press(button("Leave reader mode"));
  expect(rewrites.value).toEqual({});
});

it("never rewrites a private tab: the button only says why", async () => {
  settings.value = { ...settings.peek(), labsRewrite: true };
  const condense = vi.spyOn(mini.condense, "text");
  await openTab(true);
  await press(byText("Rewrite for me"));
  expect(root.querySelector(".reader.rw")).toBeNull();
  expect(rewrites.value).toEqual({});
  expect(condense).not.toHaveBeenCalled();
  expect(toasts.value.map((t) => t.text)).toContain("Mini never rewrites a private tab.");
});

it("retires the old rewrite on an accepted same-address Reader reload, including a late in-memory refusal", async () => {
  settings.value = { ...settings.peek(), labsRewrite: true };
  let refuse!: (error: Error) => void;
  const c = vi.spyOn(mini.condense, "text").mockImplementation(() => new Promise((_, reject) => { refuse = reject; }));
  await openTab(false);
  await press(byText("Rewrite for me"));
  await vi.waitFor(() => expect(root.querySelector(".reader.rw")).not.toBeNull());
  await press(byText("Rewrite"));
  await vi.waitFor(() => expect(c).toHaveBeenCalledOnce());
  await act(async () => { pages.value = { ...pages.peek(), [tabId]: { ...pages.peek()[tabId], loading: false, loadStart: 10, loadCompletion: 2 } }; });
  // The Reader is now gone. Deliberately finish the old fake request after the accepted new document.
  await act(async () => { refuse(new Error("retired fake rewrite")); await Promise.resolve(); });
  await vi.waitFor(() => expect(root.querySelector(".reader.rw")).toBeNull());
  expect(rewrites.value[tabId]).toBeUndefined();
  expect(modelMissing.value).toBeNull();
  expect(c).toHaveBeenCalledOnce();
});

it("Off drops a ready rewrite rather than merely hiding it until On", async () => {
  settings.value = { ...settings.peek(), labsRewrite: true };
  const c = vi.spyOn(mini.condense, "text").mockResolvedValue({ text: "Heat the oven to 160 °C.", level: "short", words: 6, sourceWords: 30, unchanged: false });
  await openTab(false); await press(byText("Rewrite for me"));
  await vi.waitFor(() => expect(root.querySelector(".reader.rw")).not.toBeNull());
  await press(byText("Rewrite")); await vi.waitFor(() => expect(root.querySelector(".rw-out")).not.toBeNull());
  await act(async () => { settings.value = { ...settings.peek(), labsRewrite: false }; });
  expect(rewrites.value[tabId]).toBeUndefined();
  expect(root.querySelector(".rw-out")).toBeNull();
  await act(async () => { settings.value = { ...settings.peek(), labsRewrite: true }; });
  expect(byText("Rewrite for me")).toBeDefined();
  expect(byText("Show rewrite")).toBeUndefined();
  expect(root.querySelector(".rw-out")).toBeNull();
  expect(c).toHaveBeenCalledOnce();
});
