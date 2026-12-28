// @vitest-environment happy-dom
// AK15: "Build one" opens the Builder app when it is installed and on; the stand-in dialog only when it is not.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, contexts, layout, toasts } from "./store";
import { BUILDER_APP, builderCarryRequest, builderInstalled, builderInstallRequest, builderRequest, builderSettleRequest, builderShareRequest, canChangeApp, changeAppInBuilder, closeBuilder, nameAppInBuilder, openBuilder, renameToShare, tellBuilderSent, type BuilderPrefill } from "./builderHook";

const app = (id: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name: "Builder", category: "developer", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Builder", slots: ["pane"] }] } }) as never;
const PREFILL: BuilderPrefill = { app: "dev.mini.notes", appName: "Notes", action: "notes.search.v1", actionTitle: "Search notes", from: "suggestion" };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = { mode: 1, items: [] }; closeBuilder();
});
afterEach(() => { apps.value = []; layout.value = { mode: 1, items: [] }; closeBuilder(); vi.unstubAllGlobals(); });

describe("openBuilder", () => {
  it("opens dev.mini.builder with the prefill as view params when it is installed", () => {
    apps.value = [app(BUILDER_APP)];
    expect(builderInstalled()).toBe(true);
    expect(openBuilder(PREFILL)).toBe("app");
    expect(builderRequest.value).toBeNull();
    const item = layout.value.items.find((i) => i.appId === BUILDER_APP);
    expect(item).toBeDefined();
    expect(item!.params).toEqual({ ...PREFILL, name: "notes-search-widget", kind: "app", surfaces: ["widget"], source: "shell" });
  });
  it("replaces a dialog that was showing once the app is there", () => {
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
    apps.value = [app(BUILDER_APP)];
    expect(openBuilder(PREFILL)).toBe("app");
    expect(builderRequest.value).toBeNull();
  });
  it("falls back to the dialog when the Builder is not installed", () => {
    expect(builderInstalled()).toBe(false);
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
    expect(layout.value.items).toEqual([]);
  });
  it("falls back to the dialog when the Builder is switched off", () => {
    apps.value = [app(BUILDER_APP, false)];
    expect(builderInstalled()).toBe(false);
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
    expect(layout.value.items).toEqual([]);
  });
  it("falls back to the dialog when the Builder has nothing to show", () => {
    apps.value = [{ id: BUILDER_APP, enabled: true, scope: { kind: "local" }, manifest: { name: "Builder", capabilities: [], views: [] } } as never];
    expect(openBuilder(PREFILL)).toBe("dialog");
    expect(builderRequest.value).toEqual(PREFILL);
  });
});

describe("openBuilder with a sentence (an app to build)", () => {
  const SENTENCE: BuilderPrefill = { app: BUILDER_APP, appName: "Builder", sentence: "A small app with a button for each of these: Search notes (Notes) and New event (Schedule)", from: "suggestion" };
  it("opens the Builder with the sentence as `prefill`, and none of the widget's fields", () => {
    apps.value = [app(BUILDER_APP)];
    expect(openBuilder(SENTENCE)).toBe("app");
    expect(builderRequest.value).toBeNull();
    expect(layout.value.items.find((i) => i.appId === BUILDER_APP)?.params).toEqual({ prefill: SENTENCE.sentence, from: "suggestion", source: "suggestion" });
  });
  it("keeps the sentence for the dialog when the Builder cannot be opened", () => {
    expect(openBuilder(SENTENCE)).toBe("dialog");
    expect(builderRequest.value).toEqual(SENTENCE);
    expect(layout.value.items).toEqual([]);
  });
});

describe("name and icon", () => {
  const built = (o: object = {}) => ({ id: "com.acme.officeequipment-b836bf", source: "file", manifest: { publisher: { id: "acme" } }, ...o });
  it("is offered for an app the Builder made, while the Builder is here", () => {
    expect(canChangeApp(built())).toBe(false);
    apps.value = [app(BUILDER_APP)];
    expect(canChangeApp(built())).toBe(true);
    expect(canChangeApp(built({ id: "dev.mini.notes" }))).toBe(false);
    expect(canChangeApp(built({ source: "portal" }))).toBe(false);
    expect(canChangeApp(built({ manifest: { publisher: { id: "someone" } } }))).toBe(false);
  });
  it("opens the Builder on that app", () => {
    expect(nameAppInBuilder("com.acme.x-b836bf")).toBe(false);
    apps.value = [app(BUILDER_APP)];
    expect(nameAppInBuilder("com.acme.x-b836bf")).toBe(true);
    expect(layout.value.items.find((i) => i.appId === BUILDER_APP)?.params).toEqual({ nameApp: "com.acme.x-b836bf" });
    // From the Share window it says so, and counts as a new ask each time.
    expect(renameToShare("com.acme.x-b836bf")).toBe(true);
    expect(layout.value.items.find((i) => i.appId === BUILDER_APP)?.params).toEqual({ nameApp: "com.acme.x-b836bf", thenShare: "yes", once: expect.stringMatching(/^[0-9a-f]{16}$/) });
  });
});

describe("change in Builder", () => {
  const ID = "com.acme.x-b836bf";
  it("opens the Builder on that app, and the one on screen takes it", () => {
    expect(changeAppInBuilder(ID)).toBe(false);
    apps.value = [app(BUILDER_APP)];
    // Builder fills the window, which opens anew each time unless the open one is asked for.
    layout.value = { mode: 1, items: [{ id: "it_1", appId: BUILDER_APP, viewId: "main", slot: "pane" } as never] };
    expect(changeAppInBuilder(ID)).toBe(true);
    expect(layout.value.items.map((i) => [i.id, i.params])).toEqual([["it_1", { changeApp: ID }]]);
  });
  it("tells Builder's own frame where a version went, and no other app's", () => {
    apps.value = [app(BUILDER_APP), app("com.other.app")];
    layout.value = { mode: 2, items: [{ id: "it_1", appId: BUILDER_APP, viewId: "main" } as never, { id: "it_2", appId: "com.other.app", viewId: "main" } as never] };
    const [own, other] = ["it_1", "it_2"].map((id) => {
      const frame = document.createElement("iframe"), postMessage = vi.fn(); frame.dataset.item = id; document.body.appendChild(frame);
      Object.defineProperty(frame, "contentWindow", { value: { postMessage } });
      return postMessage;
    });
    tellBuilderSent(ID, "1.0.2", "shared");
    expect(own).toHaveBeenCalledWith({ type: "mini.builder.sent", appId: ID, version: "1.0.2", to: "shared" }, "*");
    expect(other).not.toHaveBeenCalled();
    document.body.innerHTML = "";
  });
});

describe("an app handed over to be shared", () => {
  const pkg = { type: "mini.builder.share", appId: "com.asha.lunch", version: "1.0.2", name: "Team lunch", base64: "UEsDBA==" };
  const frameOf = (appId: string) => {
    layout.value = { mode: 1, items: [{ id: "it_1", appId, viewId: "main" } as never] };
    const frame = document.createElement("iframe"); frame.dataset.item = "it_1"; document.body.appendChild(frame);
    return frame;
  };
  const post = (data: unknown, source: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: source as Window }));
  afterEach(() => { builderShareRequest.value = null; builderInstallRequest.value = null; document.body.innerHTML = ""; });
  it("is taken from Builder's own frame", () => {
    apps.value = [app(BUILDER_APP)];
    post(pkg, frameOf(BUILDER_APP).contentWindow);
    expect(builderShareRequest.value).toEqual({ appId: "com.asha.lunch", version: "1.0.2", name: "Team lunch", base64: "UEsDBA==", records: false });
  });
  it("an app to add says which row of Builder it is, when it reads as one", () => {
    apps.value = [app(BUILDER_APP)];
    const own = frameOf(BUILDER_APP).contentWindow, add = { type: "mini.builder.install", name: "Team lunch", base64: "UEsDBA==" };
    post({ ...add, row: "app:1b9d6bcd-bbfd" }, own);
    expect(builderInstallRequest.value).toEqual({ name: "Team lunch", base64: "UEsDBA==", row: "app:1b9d6bcd-bbfd" });
    for (const row of ["n1", "app:", "app:a b", 4]) { post({ ...add, row }, own); expect(builderInstallRequest.value).toEqual({ name: "Team lunch", base64: "UEsDBA==" }); }
    // An update of an app that is here: taken out of a project by hand, it stays out.
    post({ ...add, row: "app:1b9d6bcd-bbfd", appId: "dev.mini.builder" }, own);
    expect(builderInstallRequest.value).toEqual({ name: "Team lunch", base64: "UEsDBA==" });
  });
  it("an app too big to add is said to be, and only when it came from Builder", () => {
    apps.value = [app(BUILDER_APP), app("com.other.app")];
    toasts.value = [];
    const big = { type: "mini.builder.install", name: "Album", base64: "A".repeat(8 * 1024 * 1024 + 4) };
    post(big, frameOf("com.other.app").contentWindow);
    expect(toasts.value).toEqual([]);
    document.body.innerHTML = "";
    post(big, frameOf(BUILDER_APP).contentWindow);
    expect(builderInstallRequest.value).toBeNull();
    expect(toasts.value.at(-1)?.text).toBe("This app is too big to add to Mini. Use fewer or smaller pictures in it, then try again.");
  });
  it("is not taken from another app, from nowhere, or with fields that are not what they say", () => {
    apps.value = [app(BUILDER_APP), app("com.other.app")];
    post(pkg, frameOf("com.other.app").contentWindow);
    post(pkg, null);
    document.body.innerHTML = "";
    const own = frameOf(BUILDER_APP).contentWindow;
    for (const bad of [{ appId: "../x" }, { version: "1" }, { base64: 3 }, { appId: undefined }]) post({ ...pkg, ...bad }, own);
    expect(builderShareRequest.value).toBeNull();
  });
});

describe("an app asked to settle in", () => {
  const ID = "com.acme.lunch-b836bf";
  const made = (o: object = {}) => ({ id: ID, enabled: true, firstParty: false, scope: { kind: "user" }, manifest: { name: "Lunch", capabilities: [], views: [] }, ...o }) as never;
  const frameOf = (appId: string) => {
    layout.value = { mode: 1, items: [{ id: "it_1", appId, viewId: "main" } as never] };
    document.body.innerHTML = '<iframe data-item="it_1"></iframe>';
    return document.querySelector("iframe")?.contentWindow;
  };
  const post = (data: unknown, source: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: source as Window }));
  const ask = { type: "mini.builder.settle", appId: ID };
  afterEach(() => { builderSettleRequest.value = null; document.body.innerHTML = ""; });
  it("is taken from Builder's own frame, and only the app's id is", () => {
    apps.value = [app(BUILDER_APP), made()];
    post({ ...ask, enable: true, name: "Other" }, frameOf(BUILDER_APP));
    expect(builderSettleRequest.value).toEqual({ appId: ID });
  });
  it("is not taken from another app, from nowhere, or for an id that is none", () => {
    apps.value = [app(BUILDER_APP), app("com.other.app"), made()];
    post(ask, frameOf("com.other.app"));
    post(ask, null);
    const builder = frameOf(BUILDER_APP);
    for (const appId of [undefined, 3, "", "../x", "X".repeat(9), "a".repeat(101)]) post({ type: ask.type, appId }, builder);
    expect(builderSettleRequest.value).toBeNull();
  });
  it("is not taken for an app that is not here, is off, or came with Mini", () => {
    for (const list of [[], [made({ enabled: false })], [made({ firstParty: true })]]) {
      apps.value = [app(BUILDER_APP), ...list];
      post(ask, frameOf(BUILDER_APP));
      expect(builderSettleRequest.value).toBeNull();
    }
  });
});

describe("an app handed over to be copied to another workspace", () => {
  const parcel = { type: "mini.builder.carry", project: "p1", name: "Tally", about: "", picture: "", header: { name: "Tally" }, html: "<h1>x</h1>", number: 2, version: "a".repeat(64), keeps: false, uses: [], fromTeam: false, shown: false };
  const frameOf = (appId: string) => {
    layout.value = { mode: 1, items: [{ id: "it_1", appId, viewId: "main" } as never] };
    const frame = document.createElement("iframe"); frame.dataset.item = "it_1"; document.body.appendChild(frame);
    return frame;
  };
  const post = (data: unknown, source: unknown) => window.dispatchEvent(new MessageEvent("message", { data, source: source as Window }));
  beforeEach(() => { contexts.value = { local: [{ id: "personal", name: "Home" }], accounts: [], active: { workspace: "personal" } } as never; });
  afterEach(() => { builderCarryRequest.value = null; contexts.value = null; document.body.innerHTML = ""; });
  it("is taken from Builder's own frame, with the workspace that is in front and nothing it was not asked for", () => {
    apps.value = [app(BUILDER_APP)];
    post({ ...parcel, turns: ["chat"], from: "elsewhere" }, frameOf(BUILDER_APP).contentWindow);
    const { type: _t, ...want } = parcel;
    expect(builderCarryRequest.value).toEqual({ parcel: want, from: "personal" });
  });
  it("is not taken from another app, from nowhere, while Builder is off, or when it is not an app", () => {
    apps.value = [app(BUILDER_APP), app("com.other.app")];
    post(parcel, frameOf("com.other.app").contentWindow);
    post(parcel, null);
    document.body.innerHTML = "";
    const own = frameOf(BUILDER_APP).contentWindow;
    for (const bad of [{ html: 3 }, { html: "x".repeat(200_000) }, { version: "1" }, { project: "a b" }]) post({ ...parcel, ...bad }, own);
    apps.value = [app(BUILDER_APP, false)];
    post(parcel, own);
    expect(builderCarryRequest.value).toBeNull();
  });
});
