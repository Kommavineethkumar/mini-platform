// Links clicked outside Mini (hostLinks.ts): taken from the host only when the shell is loaded and unlocked, opened
// through the one parser (openLink.ts), refused with its reason, never opened behind the lock.
import { describe, expect, it } from "vitest";
import { createHostLinks } from "./hostLinks";
import { parseOpenLink, type LinkApp } from "./openLink";

const CANVAS = "dev.mini.canvas";
const INSTALLED = new Map<string, LinkApp>([
  [CANVAS, { id: CANVAS, enabled: true, manifest: { name: "Canvas", views: [{ id: "main", outsideLinks: true }, { id: "history" }], entry: { ui: "ui/index.html" } } }],
]);
const GOOD = "mini://open?app=dev.mini.canvas&view=main&go=s1:2";

/** A host that holds at most one link and gives it once, and a shell that opens the way openUrl.ts `openLink` does. */
function setup(o: { ready?: boolean } = {}) {
  const w = {
    ready: o.ready ?? true,
    held: null as string | null,
    takes: 0,
    failTake: false,
    opened: [] as { appId: string; viewId: string; params: Record<string, string> }[],
    said: [] as string[],
    onTake: null as (() => void) | null,
  };
  const links = createHostLinks({
    take: async () => {
      w.takes++;
      if (w.failTake) throw new Error("host is away");
      const url = w.held;
      w.held = null;
      w.onTake?.();
      return url;
    },
    ready: () => w.ready,
    open: (text) => {
      const link = parseOpenLink(text, INSTALLED, "outside");
      if (!link.ok) { w.said.push(link.reason); return false; }
      w.opened.push({ appId: link.appId, viewId: link.viewId, params: link.params });
      return true;
    },
  });
  const click = async (url: string) => { w.held = url; links.arrived(); await links.idle(); };
  return { w, links, click };
}

describe("a link the host hands over", () => {
  it("opens the view it names, with its params", async () => {
    const { w, click } = setup();
    await click(GOOD);
    expect(w.opened).toEqual([{ appId: CANVAS, viewId: "main", params: { go: "s1:2" } }]);
    expect(w.said).toEqual([]);
    expect(w.held).toBeNull();
  });

  it("may name a shared item, which is read by the same rules", async () => {
    const { w, click } = setup();
    await click("mini://open?app=dev.mini.canvas&item=launch&ws=ws_1");
    expect(w.opened).toEqual([{ appId: CANVAS, viewId: "main", params: {} }]);
    await click("mini://open?app=dev.mini.canvas&view=history&item=launch");
    await click("mini://open?app=dev.mini.canvas&item=launch&go=s1:2");
    expect(w.opened).toHaveLength(1);
    expect(w.said).toHaveLength(2);
  });

  it("opens nothing for a view that did not opt in to links from outside, and says why", async () => {
    const { w, click } = setup();
    await click("mini://open?app=dev.mini.canvas&view=history");
    expect(w.opened).toEqual([]);
    expect(w.said).toHaveLength(1);
    expect(w.said[0]).toContain("outside Mini");
  });

  it("is taken once: a second arrival with nothing held opens nothing", async () => {
    const { w, links, click } = setup();
    await click(GOOD);
    links.arrived();
    await links.idle();
    expect(w.opened).toHaveLength(1);
  });

  it("is refused with the parser's reason when Mini cannot use it", async () => {
    const { w, click } = setup();
    for (const bad of [
      "mini://open?app=dev.mini.missing&view=main",
      "mini://open?app=dev.mini.canvas&view=nowhere",
      "mini://open?app=dev.mini.canvas&view=main&url=https://example.com",
      "mini://settings/nope",
      "https://example.com/",
    ]) await click(bad);
    expect(w.opened).toEqual([]);
    expect(w.said).toHaveLength(5);
    for (const reason of w.said) expect(reason.length).toBeGreaterThan(0);
    const missing = parseOpenLink("mini://open?app=dev.mini.missing&view=main", INSTALLED);
    expect(missing.ok ? "" : missing.reason).toBe(w.said[0]);
  });
});

describe("a link that arrives while Mini is locked or still loading", () => {
  it("stays in the host: nothing is taken, nothing opens", async () => {
    const { w, click } = setup({ ready: false });
    await click(GOOD);
    expect(w.takes).toBe(0);
    expect(w.held).toBe(GOOD);
    expect(w.opened).toEqual([]);
  });

  it("is taken and opened once Mini is unlocked", async () => {
    const { w, links, click } = setup({ ready: false });
    await click(GOOD);
    w.ready = true;
    links.readyChanged();
    await links.idle();
    expect(w.takes).toBe(1);
    expect(w.opened).toHaveLength(1);
  });

  it("opens only the newest of several clicks made while locked", async () => {
    const { w, links, click } = setup({ ready: false });
    await click("mini://open?app=dev.mini.canvas&view=main&go=old:1");
    await click(GOOD); // the host keeps the newer one
    w.ready = true;
    links.readyChanged();
    await links.idle();
    expect(w.opened).toEqual([{ appId: CANVAS, viewId: "main", params: { go: "s1:2" } }]);
  });

  it("opens nothing when the host dropped the link before the unlock", async () => {
    const { w, links, click } = setup({ ready: false });
    await click(GOOD);
    w.held = null; // nobody took it in time
    w.ready = true;
    links.readyChanged();
    await links.idle();
    expect(w.opened).toEqual([]);
    expect(w.said).toEqual([]);
  });

  it("is dropped, not opened, when Mini locks while the link is on its way", async () => {
    const { w, click } = setup();
    w.onTake = () => { w.ready = false; };
    await click(GOOD);
    expect(w.takes).toBe(1);
    expect(w.opened).toEqual([]);
  });

  it("an unlock with nothing arrived asks the host for nothing", async () => {
    const { w, links } = setup({ ready: false });
    w.ready = true;
    links.readyChanged();
    await links.idle();
    expect(w.takes).toBe(0);
  });
});

describe("a host that cannot be reached", () => {
  it("is asked again at the next unlock, not in a loop", async () => {
    const { w, links, click } = setup();
    w.failTake = true;
    await click(GOOD);
    expect(w.takes).toBe(1);
    expect(w.opened).toEqual([]);
    w.failTake = false;
    links.readyChanged();
    await links.idle();
    expect(w.takes).toBe(2);
    expect(w.opened).toHaveLength(1);
  });

  it("a link that arrives during a take is taken after it", async () => {
    const { w, links } = setup();
    w.held = "mini://open?app=dev.mini.canvas&view=main&go=a:1";
    w.onTake = () => { w.onTake = null; w.held = GOOD; links.arrived(); };
    links.arrived();
    await links.idle();
    expect(w.takes).toBe(2);
    expect(w.opened.map((o) => o.params.go)).toEqual(["a:1", "s1:2"]);
  });
});
