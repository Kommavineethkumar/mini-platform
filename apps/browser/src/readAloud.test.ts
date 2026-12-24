// "Read this page aloud": the article alone goes to Voice, with the way back; a private, changed or empty page sends nothing.
import { beforeEach, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const pages = signal<Record<string, Record<string, unknown>>>({});
const evalIn = vi.fn<(tabId: string, script: string) => Promise<unknown>>(), openView = vi.fn(), quietToast = vi.fn();
vi.mock("./mini", () => ({ mini: { context: { workspace: "w1" }, actions: { list: vi.fn() }, call: vi.fn(), ui: { openView }, on: vi.fn() }, isVisible: () => true }));
vi.mock("./pages", () => ({ evalIn, pages }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
const { readPageAloud, readTabAloud } = await import("./readAloud");
const { readAloudText } = await import("./core/readAloudText");

const URL_A = "https://harbourline.example/ferries";
const P = "The ferry taught the town to wait, and the town, over a hundred winters, taught the ferry to be worth the waiting";
const html = `<!doctype html><html><head><title>Ferries | Harbourline</title></head><body><nav><a href="/">Home</a> <a href="/shop">Shop now</a></nav>
<article><h1>Ferries</h1><p>${P}.[3]</p><h2>Winter<span>[edit]</span></h2><p>${P} again.</p><ol><li>Buy a ticket</li><li>Wait</li></ol></article><footer>Cookie settings. All rights reserved.</footer></body></html>`;
const tab = (o: Record<string, unknown> = {}) => ({ id: "a", url: URL_A, title: "Ferries | Harbourline", private: false, ...o });
beforeEach(() => {
  vi.resetAllMocks();
  tabs.value = { activeId: "a", tabs: [tab()] };
  pages.value = { a: { wvId: "v", loadCompletion: 1 } };
  evalIn.mockResolvedValue({ url: URL_A, html });
});

it("hands Voice the article without its menus, footers and reference marks, and the way back to the page", async () => {
  await readPageAloud("a");
  expect(openView).toHaveBeenCalledOnce();
  const v = openView.mock.lastCall?.[0];
  expect(v).toMatchObject({ app: "dev.mini.voice", view: "main", params: { intent: "share.text", from: "dev.mini.browser", data: { back: { view: "main", params: { url: URL_A } }, play: expect.any(Number) } } });
  expect(v.params.data.title).toContain("Ferries");
  for (const words of [`${P}.`, "## Winter\n", `${P} again.`, "1. Buy a ticket\n2. Wait"]) expect(v.params.data.text).toContain(words);
  expect(v.params.data.text).not.toMatch(/Shop now|Cookie|rights|\[3\]|\[edit\]/);
  expect(quietToast).not.toHaveBeenCalled();
});

it("does not read a private tab at all", async () => {
  tabs.value = { activeId: "a", tabs: [tab({ private: true })] };
  await readPageAloud("a");
  expect(evalIn).not.toHaveBeenCalled(); expect(openView).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledWith("Private pages are not shared with other apps.");
});

it.each([
  ["changed while it was read", () => { evalIn.mockImplementation(async () => { pages.value = { a: { wvId: "v", loadCompletion: 2 } }; return { url: URL_A, html }; }); }, "The page or workspace changed. Select the content again."],
  ["shows another address", () => evalIn.mockResolvedValue({ url: "https://other.example/", html }), "The page or workspace changed. Select the content again."],
  ["cannot be read", () => evalIn.mockRejectedValue(new Error("no")), "Browser couldn’t read this page. Try again after it loads."],
  ["is still loading", () => { pages.value = { a: { wvId: "v", loading: true } }; }, "Wait for this page to finish loading, then try again."],
  ["has no article", () => evalIn.mockResolvedValue({ url: URL_A, html: "<!doctype html><body><nav>Home</nav><p>Sign in</p></body>" }), "There is no article on this page. Select some words, then choose Read selection aloud."],
])("says why when the page %s", async (_n, set, said) => {
  set();
  await readPageAloud("a");
  expect(openView).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledExactlyOnceWith(said);
});

it("writes lists, quotes, tables and code so that each is heard, or shown, as what it is", () => {
  expect(readAloudText([
    { t: "p", text: "Two  spaces [12]." }, { t: "li", ordered: false, text: "One" }, { t: "li", ordered: false, text: "Two" }, { t: "quote", text: "Said" }, { t: "code", text: "a = 1" },
    { t: "table", text: "Name\tAge\nAna|B\t4", rows: [["Name", "Age"], ["Ana|B", "4"]], head: true }, { t: "figure", text: "A boat", alt: "" }, { t: "li", ordered: true, listStart: true, text: "A" }, { t: "li", ordered: true, text: "B" }, { t: "li", ordered: true, listStart: true, text: "C" },
  ])).toBe("Two spaces.\n\n- One\n- Two\n\n> Said\n\n```\na = 1\n```\n\n| Name | Age |\n| Ana/B | 4 |\n\n1. A\n2. B\n1. C");
});

it("the bar's one row reads the words selected, and the page when there are none; nothing of a private tab", async () => {
  evalIn.mockImplementation(async (_t, script) => (script.includes("getSelection") ? "Just these words. ".repeat(50).trim() : { url: URL_A, html }));
  await readTabAloud("a");
  expect(openView.mock.lastCall?.[0].params.data.text).toBe("Just these words. ".repeat(50).trim());
  evalIn.mockImplementation(async (_t, script) => (script.includes("getSelection") ? "" : { url: URL_A, html }));
  await readTabAloud("a");
  expect(openView.mock.lastCall?.[0].params.data.text).toContain("## Winter");
  evalIn.mockClear(); tabs.value = { activeId: "a", tabs: [tab({ private: true })] };
  await readTabAloud("a");
  expect(evalIn).not.toHaveBeenCalled();
});
