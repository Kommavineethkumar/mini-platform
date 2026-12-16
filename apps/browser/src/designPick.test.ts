import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { PickOutcome } from "./elementPop";
import type { DesignDeps } from "./designPick";
import { cleanHtml } from "./core/designPick";

type TestTab = { id: string; url: string; title?: string; private?: boolean; agent?: boolean; sleeping?: boolean; zoom?: number };
const TABS: TestTab[] = [
  { id: "t1", url: "https://example.com/a", title: "Example A" },
  { id: "t2", url: "https://example.com/b", title: "Example B" },
  { id: "p1", url: "https://example.com/p", private: true },
  { id: "a1", url: "https://example.com/g", agent: true },
  { id: "n1", url: "mini://newtab" },
];
const h = vi.hoisted(() => ({ n: 0 }));
const tabs = signal<{ tabs: TestTab[]; activeId: string }>({ tabs: TABS, activeId: "t1" });
const settings = signal<{ labsDesignPick: boolean }>({ labsDesignPick: true });

vi.mock("./state", () => ({ tabs, settings, uid: (p: string) => `${p}_${++h.n}` }));
vi.mock("./pages", () => ({ evalIn: vi.fn(), capturePageRect: vi.fn(), pageContainerRect: () => null, visible: signal(true) }));
vi.mock("./elementPop", () => ({ pickElement: vi.fn() }));
vi.mock("./mini", () => ({ mini: { intents: { send: vi.fn() } } }));
vi.mock("./live", () => ({ quietToast: vi.fn() }));

const D = await import("./designPick");
const { DESIGN_LIMITS } = await import("./core/designPick");

// The script is an expression, as `host.webview` eval takes it.
const run = (script: string): unknown => new Function(`return ${script}`)();
/** What the script answers, before any cleaning on the app side. */
interface Answer {
  tag: string; rect: unknown; viewport: unknown; path: string; text: string; nearby: string[]; attrs: Record<string, string>;
  role: string; name: string; styles: Record<string, string>; html: string; component: string; source: string;
}
const read = (selector: string) => run(D.designContextScript(selector)) as Answer;

const ANSWER = {
  tag: "button", rect: { x: 100, y: 200, w: 180, h: 44 }, viewport: { w: 1280, h: 800 }, path: "body > button.primary", text: "Sign up",
  nearby: [], attrs: { class: "primary" }, role: "", name: "", styles: {}, html: `<button class="primary">Sign up</button>`, component: "", source: "",
};
const PNG = { mediaType: "image/png" as const, data: "iVBORw0KGgo=" };

let picked: PickOutcome;
let deps: { [K in keyof DesignDeps]: ReturnType<typeof vi.fn> } & DesignDeps;
let ids = 0;

beforeEach(() => {
  D.resetDesignPickForTests();
  tabs.value = { tabs: TABS, activeId: "t1" };
  settings.value = { labsDesignPick: true };
  document.body.innerHTML = "";
  picked = { state: "picked", selector: "#cta", url: "https://example.com/a" };
  ids = 0;
  deps = {
    pick: vi.fn(async () => picked),
    evalIn: vi.fn(async () => ANSWER),
    capture: vi.fn(async () => PNG),
    containerRect: vi.fn(() => ({ left: 10, top: 40 })),
    visible: vi.fn(() => true),
    newId: vi.fn(() => `id${++ids}`),
    send: vi.fn(async () => ({ ok: true, handler: "dev.mini.agent", status: "opened" as const })),
    toast: vi.fn(),
  } as typeof deps;
});

const moveTab = (id: string, url: string) => { tabs.value = { ...tabs.value, tabs: tabs.value.tabs.map((t) => (t.id === id ? { ...t, url } : t)) }; };
const closeTab = (id: string) => { tabs.value = { ...tabs.value, tabs: tabs.value.tabs.filter((t) => t.id !== id) }; };

describe("the read script", () => {
  it("reads the tag, rect, viewport, path, text, nearby text, attributes, role, name and styles", () => {
    document.body.innerHTML = `<main><section class="hero wide extra"><h2>Start your free trial</h2><p>Before</p>
      <button id="cta" class="primary lg" type="submit" role="button" aria-label="Join" data-x="1" style="color: rgb(1, 2, 3)">Sign up</button><span>After</span></section></main>`;
    const el = document.querySelector("#cta") as HTMLElement;
    el.getBoundingClientRect = () => ({ left: 512, top: 300, width: 180, height: 44 }) as DOMRect;
    const r = read("#cta");
    expect(r.tag).toBe("button");
    expect(r.rect).toEqual({ x: 512, y: 300, w: 180, h: 44 });
    expect(r.viewport).toEqual({ w: window.innerWidth, h: window.innerHeight });
    expect(r.path).toBe("html > body > main > section.hero.wide > button#cta");
    expect(r.text).toBe("Sign up");
    expect(r.nearby).toEqual(["Before", "After", "Start your free trial"]);
    expect(r.attrs).toMatchObject({ id: "cta", class: "primary lg", type: "submit", role: "button", "aria-label": "Join", "data-x": "1" });
    expect(r.role).toBe("button");
    expect(r.name).toBe("Join");
    expect(r.styles.color).toBe("rgb(1, 2, 3)");
    expect(r.html).toContain(`<button id="cta"`);
    expect(r.component).toBe("");
    expect(r.source).toBe("");
  });

  it("answers null for a missing element", () => {
    expect(read("#nope")).toBeNull();
  });

  it("skips generated class names in the path", () => {
    document.body.innerHTML = `<div class="Button_root__aB3dE9xYz card ${"x".repeat(41)}"><i id="i"></i></div>`;
    expect(read("#i").path).toBe("html > body > div.card > i#i");
  });

  it("a typed password is nowhere in the answer: not in the text, the attributes or the HTML", () => {
    document.body.innerHTML = `<form id="f"><label>Password</label><input type="password" name="pw" value="hunter2"><input type="hidden" name="csrf" value="tok123">
      <input id="q" type="text" name="q" value="typed-secret"><textarea>draft-secret</textarea><select><option value="opt-secret" selected>One</option></select></form>`;
    const form = JSON.stringify(read("#f"));
    for (const secret of ["hunter2", "tok123", "typed-secret", "draft-secret", "opt-secret"]) expect(form).not.toContain(secret);
    const field = read("#q");
    expect(field.text).toBe("");
    expect(field.attrs.value).toBeUndefined();
    expect(JSON.stringify(field)).not.toContain("typed-secret");
  });

  it("answers no HTML for a password field picked directly", () => {
    document.body.innerHTML = `<input id="pw" type="password" value="hunter2" placeholder="Password">`;
    const r = read("#pw");
    expect(r.html).toBe("");
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });

  it("leaves scripts, styles and frames out of the HTML, with event handlers and long inline styles", () => {
    document.body.innerHTML = `<div id="d" onclick="steal()" style="${"color:red;".repeat(30)}"><script>var token = "abc"</script><style>.x{}</style>
      <iframe srcdoc="framed"></iframe><object data="x.swf"></object><svg><path d="M0 0"></path></svg><b onmouseover="x()" style="color:red">kept</b></div>`;
    const html = read("#d").html;
    for (const gone of ["<script", "token", "<style", "<iframe", "framed", "<object", "<path", "onclick", "onmouseover", "steal", "color:red;color:red;"]) expect(html).not.toContain(gone);
    expect(html).toContain(`<b style="color:red">kept</b>`);
    expect(html).toContain("<svg></svg>");
  });

  it("keeps on the HTML's tags only the attributes the part's list may carry: a signed address or a form token kept elsewhere stays on the page", () => {
    document.body.innerHTML = `<div id="d" data-state="tok-data"><img class="lazy" alt="Team" src="/p.jpg" data-src="https://cdn.e.com/p.jpg?X-Amz-Signature=sig-data"
      srcset="https://cdn.e.com/p.jpg?X-Amz-Signature=sig-set 2x"><a href="/posts/1" data-method="delete" data-csrf="tok-csrf" ping="https://t.e.com/?u=tok-ping">Delete</a>
      <form action="/pay" method="post"><button type="submit" formaction="/go?access_token=tok-form" aria-label="Pay" disabled>Pay</button></form>
      <video poster="https://e.com/p.png?sig=tok-poster"></video></div>`;
    const html = read("#d").html;
    for (const gone of ["tok-", "sig-", "data-", "srcset", "formaction", "poster", "ping=", "disabled"]) expect(html).not.toContain(gone);
    expect(html).toContain(`<img class="lazy" alt="Team" src="/p.jpg">`);
    expect(html).toContain(`<a href="/posts/1">Delete</a>`);
    expect(html).toContain(`<form action="/pay" method="post"><button type="submit" aria-label="Pay">Pay</button></form>`);
    // The app's own pass has nothing left to take out of it.
    expect(cleanHtml(html)).toBe(html.trim());
  });

  it("takes text from the cleaned copy when the page has no innerText, so script text does not leak", () => {
    document.body.innerHTML = `<div id="a"><script>var secretScript = 1</script><style>.hiddenRule{}</style>Visible words</div><div id="b"><script>var siblingScript = 2</script>Sibling</div>`;
    for (const el of Array.from(document.querySelectorAll("div"))) Object.defineProperty(el, "innerText", { value: undefined, configurable: true });
    const r = read("#a");
    expect(r.text).toBe("Visible words");
    expect(r.nearby).toEqual(["Sibling"]);
  });

  it("names the React components and the source file when the page was built for development", () => {
    document.body.innerHTML = `<button id="cta">Sign up</button>`;
    const el = document.querySelector("#cta") as unknown as Record<string, unknown>;
    function Button() {}
    function Hero() {}
    const memoApp = { type: { displayName: "App" } };
    el.__reactFiber$abc123 = {
      type: "button", _debugSource: { fileName: "/Users/me/app/src/Hero.tsx", lineNumber: 42 },
      return: { type: Button, return: { type: "div", return: { type: Hero, _debugSource: { fileName: "/other/src/Page.tsx", lineNumber: 7 }, return: { type: Button, return: { type: memoApp, return: null } } } } },
    };
    const r = read("#cta");
    expect(r.component).toBe("Button < Hero < App");
    expect(r.source).toBe("src/Hero.tsx:42");
  });

  it("uses the last three path segments when the file is not under src", () => {
    document.body.innerHTML = `<p id="p">x</p>`;
    const el = document.querySelector("#p") as unknown as Record<string, unknown>;
    el.__reactInternalInstance$z = { type: { render: { name: "Card" } }, _debugSource: { fileName: "C:\\work\\site\\components\\ui\\Card.jsx" }, return: null };
    const r = read("#p");
    expect(r.component).toBe("Card");
    expect(r.source).toBe("components/ui/Card.jsx");
  });

  it("without React both are absent, and a fiber that throws does not fail the read", () => {
    document.body.innerHTML = `<p id="p">hello</p>`;
    expect(read("#p")).toMatchObject({ component: "", source: "", text: "hello" });
    const el = document.querySelector("#p") as unknown as Record<string, unknown>;
    el.__reactFiber$x = { get type(): unknown { throw new Error("boom"); } };
    expect(read("#p")).toMatchObject({ component: "", source: "", text: "hello" });
  });

  it("leaves the document unchanged", () => {
    document.body.innerHTML = `<form id="f" onsubmit="go()"><input value="v" type="text"><script>1</script><textarea>t</textarea></form>`;
    const before = document.documentElement.outerHTML;
    const keys = Object.keys(window).length;
    read("#f");
    expect(document.documentElement.outerHTML).toBe(before);
    expect(Object.keys(window).length).toBe(keys);
  });

  it("embeds the path as a string, never as code", () => {
    const script = D.designContextScript(`a"); window.hacked = 1; ("`);
    expect(run(script)).toBeNull();
    expect((window as unknown as Record<string, unknown>).hacked).toBeUndefined();
  });
});

describe("pointOutElement", () => {
  it("is unavailable with the switch off, for a private tab, an agent tab, a mini:// tab and an unknown tab; nothing is evaluated", async () => {
    for (const id of ["p1", "a1", "n1", "nope"]) expect(await D.pointOutElement(id, deps)).toBe("unavailable");
    settings.value = { labsDesignPick: false };
    expect(await D.pointOutElement("t1", deps)).toBe("unavailable");
    expect(deps.pick).not.toHaveBeenCalled();
    expect(deps.evalIn).not.toHaveBeenCalled();
    expect(deps.capture).not.toHaveBeenCalled();
    expect(D.designDraft.value).toBeNull();
  });

  it("passes on a cancelled pick and a page that cannot be picked from", async () => {
    picked = { state: "cancelled" };
    expect(await D.pointOutElement("t1", deps)).toBe("cancelled");
    picked = { state: "unavailable" };
    expect(await D.pointOutElement("t1", deps)).toBe("unavailable");
    expect(deps.pick).toHaveBeenCalledWith("t1", { tip: D.DESIGN_TIP });
    expect(deps.evalIn).not.toHaveBeenCalled();
    expect(D.designPicking.value).toBe(false);
  });

  it("is unreadable when the page answers null, nonsense, or the read fails", async () => {
    for (const bad of [null, "x", { tag: "button" }, { ...ANSWER, rect: { x: 0, y: 0, w: 0, h: 0 } }]) {
      deps.evalIn.mockResolvedValueOnce(bad);
      expect(await D.pointOutElement("t1", deps)).toBe("unreadable");
    }
    deps.evalIn.mockRejectedValueOnce(new Error("gone"));
    expect(await D.pointOutElement("t1", deps)).toBe("unreadable");
    expect(deps.capture).not.toHaveBeenCalled();
    expect(D.designDraft.value).toBeNull();
  });

  it("refuses a path the picker would not write before anything is evaluated", async () => {
    for (const selector of [`#a"]`, "div</script>", "a, b", ""]) {
      picked = { state: "picked", selector, url: "https://example.com/a" };
      expect(await D.pointOutElement("t1", deps)).toBe("unreadable");
    }
    expect(deps.evalIn).not.toHaveBeenCalled();
  });

  it("adds one part with the parsed context and a picture of the element with 8 px around it", async () => {
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    expect(deps.evalIn).toHaveBeenCalledWith("t1", D.designContextScript("#cta"));
    expect(deps.capture).toHaveBeenCalledWith("t1", { x: 102, y: 232, w: 196, h: 60 }, DESIGN_LIMITS.pictureSide);
    const draft = D.designDraft.value;
    expect(draft).toMatchObject({ tabId: "t1", url: "https://example.com/a", title: "Example A" });
    expect(draft?.parts).toEqual([{ id: "id1", n: 1, note: "", picture: PNG, context: expect.objectContaining({ selector: "#cta", label: `button "Sign up"`, tag: "button" }) }]);
  });

  it("places the picture by the tab's zoom", async () => {
    tabs.value = { ...tabs.value, tabs: TABS.map((t) => (t.id === "t1" ? { ...t, zoom: 2 } : t)) };
    await D.pointOutElement("t1", deps);
    expect(deps.capture).toHaveBeenCalledWith("t1", { x: 202, y: 432, w: 376, h: 104 }, DESIGN_LIMITS.pictureSide);
  });

  it("still adds the part, without a picture, when the capture answers nothing, fails, or is not a PNG", async () => {
    deps.capture.mockResolvedValueOnce(null);
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    deps.capture.mockRejectedValueOnce(new Error("no"));
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    deps.capture.mockResolvedValueOnce({ mediaType: "image/png", data: "not base64!" });
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    expect(D.designDraft.value?.parts.map((p) => "picture" in p)).toEqual([false, false, false]);
  });

  it("takes no picture of a sleeping tab, a Browser that is not on screen, or before the page area exists", async () => {
    deps.visible.mockReturnValueOnce(false);
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    deps.containerRect.mockReturnValueOnce(null);
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    tabs.value = { ...tabs.value, tabs: TABS.map((t) => (t.id === "t1" ? { ...t, sleeping: true } : t)) };
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    expect(deps.capture).not.toHaveBeenCalled();
    expect(D.designDraft.value?.parts.length).toBe(3);
  });

  it("is cancelled when the address changed between the pick and the read, and nothing is read", async () => {
    deps.pick.mockImplementationOnce(async () => { moveTab("t1", "https://example.com/elsewhere"); return picked; });
    expect(await D.pointOutElement("t1", deps)).toBe("cancelled");
    expect(deps.evalIn).not.toHaveBeenCalled();
    expect(D.designDraft.value).toBeNull();
  });

  it.each([
    ["pick", false], ["evalIn", false], ["pick", true], ["evalIn", true],
  ] as const)("stops before any further page read when the lab is disabled during %s (re-enabled: %s)", async (stage, reenable) => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    if (stage === "pick") deps.pick.mockImplementationOnce(async () => { await pending; return picked; });
    else deps.evalIn.mockImplementationOnce(async () => { await pending; return ANSWER; });

    const result = D.pointOutElement("t1", deps);
    await vi.waitFor(() => expect(deps[stage]).toHaveBeenCalledTimes(1));
    settings.value = { labsDesignPick: false };
    if (reenable) settings.value = { labsDesignPick: true };
    release();

    expect(await result).toBe("cancelled");
    expect(deps.evalIn).toHaveBeenCalledTimes(stage === "pick" ? 0 : 1);
    expect(deps.capture).not.toHaveBeenCalled();
    expect(D.designDraft.value).toBeNull();
    expect(D.designPicking.value).toBe(false);

    if (reenable) {
      expect(await D.pointOutElement("t1", deps)).toBe("added");
      expect(deps.capture).toHaveBeenCalledTimes(1);
      expect(D.designDraft.value?.parts).toHaveLength(1);
    }
  });

  it("is cancelled when the page moved on during the read or the picture, or the tab closed", async () => {
    deps.evalIn.mockImplementationOnce(async () => { moveTab("t1", "https://example.com/elsewhere"); return ANSWER; });
    expect(await D.pointOutElement("t1", deps)).toBe("cancelled");
    expect(deps.capture).not.toHaveBeenCalled();
    tabs.value = { tabs: TABS, activeId: "t1" };
    deps.capture.mockImplementationOnce(async () => { closeTab("t1"); return PNG; });
    expect(await D.pointOutElement("t1", deps)).toBe("cancelled");
    expect(D.designDraft.value).toBeNull();
  });

  it("a second pick on the same page appends part 2; a pick on another tab starts a new draft", async () => {
    await D.pointOutElement("t1", deps);
    picked = { state: "picked", selector: "#other", url: "https://example.com/a" };
    expect(await D.pointOutElement("t1", deps)).toBe("added");
    expect(D.designDraft.value?.parts.map((p) => [p.n, p.context.selector])).toEqual([[1, "#cta"], [2, "#other"]]);
    picked = { state: "picked", selector: "#b", url: "https://example.com/b" };
    expect(await D.pointOutElement("t2", deps)).toBe("added");
    expect(D.designDraft.value).toMatchObject({ tabId: "t2", url: "https://example.com/b" });
    expect(D.designDraft.value?.parts.map((p) => [p.n, p.context.selector])).toEqual([[1, "#b"]]);
  });

  it("the sixth pick is full, before the picker opens", async () => {
    for (let i = 0; i < DESIGN_LIMITS.parts; i++) expect(await D.pointOutElement("t1", deps)).toBe("added");
    deps.pick.mockClear();
    expect(await D.pointOutElement("t1", deps)).toBe("full");
    expect(deps.pick).not.toHaveBeenCalled();
    expect(D.designDraft.value?.parts.length).toBe(DESIGN_LIMITS.parts);
  });

  it("says it is picking while the person chooses, so the dialog can step aside", async () => {
    let seen = false;
    deps.pick.mockImplementationOnce(async () => { seen = D.designPicking.value; return picked; });
    await D.pointOutElement("t1", deps);
    expect(seen).toBe(true);
    expect(D.designPicking.value).toBe(false);
  });
});

describe("the draft", () => {
  it("notes are kept per part, and removing a part renumbers; the last one takes the draft with it", async () => {
    await D.pointOutElement("t1", deps);
    await D.pointOutElement("t1", deps);
    D.noteDesignPart("id2", "second");
    expect(D.designDraft.value?.parts.map((p) => p.note)).toEqual(["", "second"]);
    D.removeDesignPart("id1");
    expect(D.designDraft.value?.parts.map((p) => [p.id, p.n, p.note])).toEqual([["id2", 1, "second"]]);
    D.removeDesignPart("id2");
    expect(D.designDraft.value).toBeNull();
  });

  it("is dropped when its tab moves to another address, closes, or the switch goes off", async () => {
    const stop = D.startDesignPick();
    await D.pointOutElement("t1", deps);
    moveTab("t1", "https://example.com/next");
    expect(D.designDraft.value).toBeNull();

    tabs.value = { tabs: TABS, activeId: "t1" };
    await D.pointOutElement("t1", deps);
    expect(D.designDraft.value).not.toBeNull();
    closeTab("t1");
    expect(D.designDraft.value).toBeNull();

    tabs.value = { tabs: TABS, activeId: "t1" };
    await D.pointOutElement("t1", deps);
    settings.value = { labsDesignPick: false };
    expect(D.designDraft.value).toBeNull();
    stop();
  });

  it("is kept while other tabs change, and no longer watched once stopped", async () => {
    const stop = D.startDesignPick();
    await D.pointOutElement("t1", deps);
    moveTab("t2", "https://example.com/other");
    expect(D.designDraft.value).not.toBeNull();
    stop();
    moveTab("t1", "https://example.com/next");
    expect(D.designDraft.value).not.toBeNull();
  });
});

describe("sendDesignDraft", () => {
  it("is empty with no draft", async () => {
    expect(await D.sendDesignDraft(deps)).toBe("empty");
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("sends once, as ask.agent data with the prompt, the block and the pictures, and clears the draft", async () => {
    await D.pointOutElement("t1", deps);
    D.noteDesignPart("id1", "Make it green.");
    expect(await D.sendDesignDraft(deps)).toBe("sent");
    expect(deps.send).toHaveBeenCalledTimes(1);
    const payload = deps.send.mock.calls[0]?.[0];
    expect(Object.keys(payload)).toEqual(["prompt", "attachments"]);
    expect(payload.prompt).toBe("On this page, about part 1 (button): Make it green.");
    expect(payload.attachments).toEqual([
      { kind: "text", title: "Page parts · example.com", url: "https://example.com/a", text: expect.stringContaining("My note: Make it green.") },
      { kind: "image", title: `Part 1 · button "Sign up"`, mediaType: "image/png", data: PNG.data },
    ]);
    expect(D.designDraft.value).toBeNull();
    expect(deps.toast).not.toHaveBeenCalled();
  });

  it("is changed, and sends nothing, when the tab moved on, closed or went private", async () => {
    await D.pointOutElement("t1", deps);
    moveTab("t1", "https://example.com/next");
    expect(await D.sendDesignDraft(deps)).toBe("changed");
    expect(D.designDraft.value).toBeNull();

    tabs.value = { tabs: TABS, activeId: "t1" };
    await D.pointOutElement("t1", deps);
    closeTab("t1");
    expect(await D.sendDesignDraft(deps)).toBe("changed");
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("keeps the draft, without a toast, when the person closes the app chooser", async () => {
    await D.pointOutElement("t1", deps);
    deps.send.mockResolvedValueOnce({ ok: false, handler: null, status: "cancelled" });
    expect(await D.sendDesignDraft(deps)).toBe("cancelled");
    expect(D.designDraft.value?.parts.length).toBe(1);
    expect(deps.toast).not.toHaveBeenCalled();
  });

  it("keeps the draft and says why when the intent reports an error, is refused, finds no app, or never answers", async () => {
    await D.pointOutElement("t1", deps);
    deps.send.mockResolvedValueOnce({ ok: false, handler: null, status: "error", error: { code: "x", message: "The Agent is not installed." } });
    expect(await D.sendDesignDraft(deps)).toBe("failed");
    expect(deps.toast).toHaveBeenLastCalledWith("The Agent is not installed.");
    for (const status of ["denied", "none", "pending"] as const) {
      deps.send.mockResolvedValueOnce({ ok: false, handler: null, status });
      expect(await D.sendDesignDraft(deps)).toBe("failed");
      expect(deps.toast).toHaveBeenLastCalledWith("No app is available for this action.");
    }
    deps.send.mockRejectedValueOnce(new Error("Timed out"));
    expect(await D.sendDesignDraft(deps)).toBe("failed");
    expect(deps.toast).toHaveBeenLastCalledWith("Timed out");
    expect(D.designDraft.value?.parts.length).toBe(1);
  });

  it("a second send while one is in flight is busy", async () => {
    await D.pointOutElement("t1", deps);
    let answer: (v: { ok: boolean; handler: string | null }) => void = () => {};
    deps.send.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const first = D.sendDesignDraft(deps);
    expect(await D.sendDesignDraft(deps)).toBe("busy");
    answer({ ok: true, handler: "dev.mini.agent" });
    expect(await first).toBe("sent");
    expect(deps.send).toHaveBeenCalledTimes(1);
  });

  it("does not clear a newer draft that began while the chooser was up", async () => {
    await D.pointOutElement("t1", deps);
    deps.send.mockImplementationOnce(async () => {
      D.discardDesignDraft();
      picked = { state: "picked", selector: "#b", url: "https://example.com/b" };
      await D.pointOutElement("t2", deps);
      return { ok: true, handler: "dev.mini.agent" };
    });
    expect(await D.sendDesignDraft(deps)).toBe("sent");
    expect(D.designDraft.value).toMatchObject({ tabId: "t2" });
  });
});

describe("what the read script leaves on the page", () => {
  it("does not read a script or style next to the part as nearby text", () => {
    document.body.innerHTML = `<section><script>var csrfToken = "tok-in-script"</script><button id="cta">Buy</button><style>.rule-in-style{}</style></section>`;
    const r = read("#cta");
    expect(r.nearby).toEqual([]);
    expect(JSON.stringify(r)).not.toContain("tok-in-script");
    expect(JSON.stringify(r)).not.toContain("rule-in-style");
  });

  it("leaves out what the person typed into an editable area, picked directly, from inside, around it or beside it", () => {
    document.body.innerHTML = `<div id="wrap"><h2>Compose</h2><div id="ed" contenteditable="true" class="editor"><p id="para">typed-letter</p></div><button id="send">Send</button></div>`;
    for (const id of ["#ed", "#para", "#wrap", "#send"]) expect(JSON.stringify(read(id))).not.toContain("typed-letter");
    expect(read("#ed").html).toContain(`class="editor"`);
    expect(read("#wrap").html).toContain("<h2>Compose</h2>");
    expect(read("#send").nearby).toEqual(["Compose"]);
  });

  it("still reads text the page marks as not editable", () => {
    document.body.innerHTML = `<p id="p" contenteditable="false">Fixed words</p>`;
    expect(read("#p").html).toContain("Fixed words");
  });
});

describe("one thing at a time", () => {
  it("a second press while the person is still choosing changes nothing and leaves the dialog aside", async () => {
    let finish: (p: PickOutcome) => void = () => {};
    deps.pick.mockImplementationOnce(() => new Promise<PickOutcome>((resolve) => { finish = resolve; }));
    const first = D.pointOutElement("t1", deps);
    expect(D.designPicking.value).toBe(true);
    expect(await D.pointOutElement("t1", deps)).toBe("cancelled");
    expect(D.designPicking.value).toBe(true);
    expect(deps.pick).toHaveBeenCalledTimes(1);
    finish(picked);
    expect(await first).toBe("added");
    expect(D.designPicking.value).toBe(false);
  });

  it("nothing is added while the draft is on its way to the Agent, so what was sent is what goes", async () => {
    await D.pointOutElement("t1", deps);
    let answer: (r: { ok: boolean; status: "opened" }) => void = () => {};
    deps.send.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const sent = D.sendDesignDraft(deps);
    deps.pick.mockClear();
    expect(await D.pointOutElement("t1", deps)).toBe("cancelled");
    expect(deps.pick).not.toHaveBeenCalled();
    answer({ ok: true, status: "opened" });
    expect(await sent).toBe("sent");
    expect(D.designDraft.value).toBeNull();
  });
});
