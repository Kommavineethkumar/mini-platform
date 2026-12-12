// A link's destination comes from the PDF, so it is untrusted: anything not shaped like a destination, or naming a page
// the document does not have, resolves to nothing. A good one lands on the point it names, as a fraction of the page box
// as shown. The fake viewport applies pdf.js's own PageViewport transform; the expected fractions are worked out by hand.
import { describe, expect, it, vi } from "vitest";
import { ADDRESS_COPIED, LINK_COPIED, makeFollower, findDest, landing, MISSING_TARGET, SEND_HOLD_MS, type FollowDeps, type SendResult } from "../src/view/follow";
import type { LinkTarget } from "../src/view/links";
import type { Rotation } from "../src/core";
import type { PdfDocument, PdfPage, PdfViewport } from "../src/pdf";

type Box = [number, number, number, number];

/** pdf.js's `PageViewport` at `scale` for a page box `[x0, y0, x1, y1]` and a total rotation. */
function viewport(view: Box, scale: number, rotation: number): PdfViewport {
  const [x0, y0, x1, y1] = view;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const [a, b, c, d] = ({ 0: [1, 0, 0, -1], 90: [0, 1, 1, 0], 180: [-1, 0, 0, 1], 270: [0, -1, -1, 0] } as Record<number, number[]>)[rotation]!;
  const sideways = a === 0;
  const offX = sideways ? Math.abs(cy - y0) * scale : Math.abs(cx - x0) * scale;
  const offY = sideways ? Math.abs(cx - x0) * scale : Math.abs(cy - y0) * scale;
  const width = (sideways ? y1 - y0 : x1 - x0) * scale, height = (sideways ? x1 - x0 : y1 - y0) * scale;
  const m = [a * scale, b * scale, c * scale, d * scale, offX - a * scale * cx - c * scale * cy, offY - b * scale * cx - d * scale * cy];
  const at = (x: number, y: number) => [x * m[0]! + y * m[2]! + m[4]!, x * m[1]! + y * m[3]! + m[5]!];
  return {
    width, height, scale, rotation,
    convertToViewportRectangle: ([p, q, r, s]) => [...at(p, q), ...at(r, s)] as Box,
  };
}

const fakePage = (n: number, rotate = 0, view: Box = [0, 0, 612, 792]): PdfPage =>
  ({ pageNumber: n, rotate, getViewport: ({ scale, rotation }: { scale: number; rotation?: number }) => viewport(view, scale, rotation ?? rotate) }) as unknown as PdfPage;

const REF = { num: 12, gen: 0 };

interface Fake {
  numPages?: number;
  names?: Record<string, unknown>;
  pages?: Record<number, PdfPage | "reject">;
  pageIndex?: (ref: unknown) => Promise<number>;
  getDestination?: (id: string) => Promise<unknown[] | null>;
}

function fakeDoc(f: Fake = {}) {
  const getDestination = vi.fn(f.getDestination ?? (async (id: string) => (f.names?.[id] as unknown[] | undefined) ?? null));
  const getPageIndex = vi.fn(f.pageIndex ?? (async (ref: unknown) => (ref === REF ? 2 : Promise.reject(new Error("bad ref")))));
  const getPage = vi.fn(async (n: number) => {
    const p = f.pages?.[n] ?? fakePage(n);
    if (p === "reject") throw new Error("broken page");
    return p;
  });
  const doc = { numPages: f.numPages ?? 4, getDestination, getPageIndex, getPage } as unknown as PdfDocument;
  return { doc, getDestination, getPageIndex, getPage };
}

const name = (n: string) => ({ name: n });

describe("findDest and landing", () => {
  /** Finds a destination and places it at `rotation`, as following one does. */
  const at = async (dest: unknown, rotation: Rotation = 0, f: Fake = {}) => {
    const found = await findDest(fakeDoc(f).doc, dest);
    return found && landing(found, rotation);
  };

  it("refuses what pageOfDest refuses", async () => {
    for (const bad of [5, {}, [], [null], [-1], [1.5], [4], "n".repeat(2049)]) {
      expect(await at(bad), JSON.stringify(bad).slice(0, 20)).toBeNull();
    }
    expect(await at("x", 0, { getDestination: () => Promise.reject(new Error("no")) })).toBeNull();
    expect(await at([REF], 0, { pageIndex: () => Promise.reject(new Error("no")) })).toBeNull();
  });

  // A 612 x 792 page at reader rotation 0: a PDF point (x, y) shows at (x, 792 - y).
  it("lands /XYZ on its point, ignoring the zoom", async () => {
    expect(await at([REF, name("XYZ"), 100, 700, 4])).toStrictEqual({ page: 3, pos: { x: 100 / 612, y: 92 / 792 } });
  });

  it("lands /FitH and /FitBH on their top, with no position across", async () => {
    expect(await at([0, name("FitH"), 500])).toStrictEqual({ page: 1, pos: { y: 292 / 792 } });
    expect(await at([0, name("FitBH"), 600])).toStrictEqual({ page: 1, pos: { y: 192 / 792 } });
  });

  it("lands /FitV and /FitBV on their left, with no position down", async () => {
    expect(await at([0, name("FitV"), 306])).toStrictEqual({ page: 1, pos: { x: 0.5 } });
    expect(await at([0, name("FitBV"), 153])).toStrictEqual({ page: 1, pos: { x: 0.25 } });
  });

  it("lands /FitR on its top-left corner", async () => {
    expect(await at([0, name("FitR"), 100, 200, 300, 600])).toStrictEqual({ page: 1, pos: { x: 100 / 612, y: 192 / 792 } });
  });

  it("lands /Fit, /FitB and an unknown kind on the top of the page", async () => {
    expect(await at([1, name("Fit")])).toStrictEqual({ page: 2 });
    expect(await at([1, name("FitB")])).toStrictEqual({ page: 2 });
    expect(await at([1, name("Zoom"), 100, 700])).toStrictEqual({ page: 2 });
    expect(await at([1, "XYZ", 100, 700])).toStrictEqual({ page: 2 });
    expect(await at([1])).toStrictEqual({ page: 2 });
  });

  it("turns /XYZ with the reader's rotation", async () => {
    // At 90 the page shows 792 wide and 612 high, and (x, y) shows at (y, x).
    expect(await at([0, name("XYZ"), 100, 700, null], 90)).toStrictEqual({ page: 1, pos: { x: 700 / 792, y: 100 / 612 } });
    // At 180, (x, y) shows at (612 - x, y).
    expect(await at([0, name("XYZ"), 100, 700, null], 180)).toStrictEqual({ page: 1, pos: { x: 512 / 612, y: 700 / 792 } });
  });

  it("turns /XYZ with the page's own /Rotate, and with both", async () => {
    const pages = { 1: fakePage(1, 90) };
    expect(await at([0, name("XYZ"), 100, 700, null], 0, { pages })).toStrictEqual({ page: 1, pos: { x: 700 / 792, y: 100 / 612 } });
    expect(await at([0, name("XYZ"), 100, 700, null], 90, { pages })).toStrictEqual({ page: 1, pos: { x: 512 / 612, y: 700 / 792 } });
  });

  it("resolves page-only destinations without waiting for an unread page", async () => {
    const { doc, getPage } = fakeDoc({ names: { chapter: [1, name("XYZ"), null, null, null] } });
    let completePageRead: (() => void) | undefined;
    getPage.mockImplementation(() => new Promise<PdfPage>(resolve => {
      completePageRead = () => resolve(fakePage(2));
    }));
    const targets = ["chapter", [1, name("FitH"), null]];
    for (const target of targets) {
      const onFound = vi.fn();
      const finding = findDest(doc, target).then(onFound);
      await new Promise(resolve => setTimeout(resolve, 0));
      try {
        expect(onFound).toHaveBeenCalledWith({ page: 2 });
        expect(getPage).not.toHaveBeenCalled();
      } finally { completePageRead?.(); await finding; }
    }
  });

  it("gives a null or missing coordinate no position on its screen axis, and no point when both are", async () => {
    expect(await at([0, name("XYZ"), null, null, null])).toStrictEqual({ page: 1 });
    expect(await at([0, name("XYZ"), null, 700])).toStrictEqual({ page: 1, pos: { y: 92 / 792 } });
    expect(await at([0, name("XYZ"), 100])).toStrictEqual({ page: 1, pos: { x: 100 / 612 } });
    expect(await at([0, name("FitH"), null])).toStrictEqual({ page: 1 });
    // A page box that does not start at the origin.
    const pages = { 1: fakePage(1, 0, [10, 20, 622, 812]) };
    expect(await at([0, name("XYZ"), null, null], 0, { pages })).toStrictEqual({ page: 1 });
    // The box is 612 wide from x = 10: 316 is 306 in, half way.
    expect(await at([0, name("XYZ"), 316, null], 0, { pages })).toStrictEqual({ page: 1, pos: { x: 0.5 } });
    // Both given: the box's top is y = 812, so (316, 516) shows at (316 - 10, 812 - 516) = (306, 296) of 612 x 792.
    expect(await at([0, name("XYZ"), 316, 516], 0, { pages })).toStrictEqual({ page: 1, pos: { x: 0.5, y: 296 / 792 } });
    expect(await at([0, name("XYZ"), null, null], 90)).toStrictEqual({ page: 1 });
  });

  // A 612 x 792 page, (x, y) in PDF space, shown as a fraction of the box as turned:
  //   0: (x / 612, (792 - y) / 792)      90: (y / 792, x / 612)
  // 180: ((612 - x) / 612, y / 792)      270: ((792 - y) / 792, (612 - x) / 612)
  // At 0 and 180 PDF x is across and PDF y down; at 90 and 270 they swap. A missing coordinate leaves its axis out.
  it("puts the axis a coordinate names where the total rotation turns it", async () => {
    const cases: [unknown[], Record<0 | 90 | 180 | 270, { x?: number; y?: number } | undefined>][] = [
      [[0, name("XYZ"), null, null], { 0: undefined, 90: undefined, 180: undefined, 270: undefined }],
      [[0, name("XYZ"), 100, null], { 0: { x: 100 / 612 }, 90: { y: 100 / 612 }, 180: { x: 512 / 612 }, 270: { y: 512 / 612 } }],
      [[0, name("XYZ"), null, 700], { 0: { y: 92 / 792 }, 90: { x: 700 / 792 }, 180: { y: 700 / 792 }, 270: { x: 92 / 792 } }],
      [[0, name("FitH"), 700], { 0: { y: 92 / 792 }, 90: { x: 700 / 792 }, 180: { y: 700 / 792 }, 270: { x: 92 / 792 } }],
      [[0, name("FitV"), 100], { 0: { x: 100 / 612 }, 90: { y: 100 / 612 }, 180: { x: 512 / 612 }, 270: { y: 512 / 612 } }],
    ];
    for (const [dest, want] of cases) {
      for (const r of [0, 90, 180, 270] as const) {
        const pos = want[r];
        expect(await at(dest, r), `${JSON.stringify(dest)} at ${r}`).toStrictEqual(pos ? { page: 1, pos } : { page: 1 });
      }
    }
  });

  it("counts the page's own /Rotate in the total rotation for a missing coordinate", async () => {
    const pages = { 1: fakePage(1, 90) };
    // /Rotate 90 at reader 0 is 90 in all: PDF x is down.
    expect(await at([0, name("XYZ"), 100, null], 0, { pages })).toStrictEqual({ page: 1, pos: { y: 100 / 612 } });
    expect(await at([0, name("FitH"), 700], 0, { pages })).toStrictEqual({ page: 1, pos: { x: 700 / 792 } });
    // 90 + 90 is 180: PDF x is across again, from the right.
    expect(await at([0, name("XYZ"), 100, null], 90, { pages })).toStrictEqual({ page: 1, pos: { x: 512 / 612 } });
    expect(await at([0, name("FitH"), 700], 90, { pages })).toStrictEqual({ page: 1, pos: { y: 700 / 792 } });
  });

  it("gives no point for coordinates that are not finite numbers", async () => {
    expect(await at([0, name("XYZ"), NaN, 700])).toStrictEqual({ page: 1 });
    expect(await at([0, name("XYZ"), 100, Infinity])).toStrictEqual({ page: 1 });
    expect(await at([0, name("FitH"), -Infinity])).toStrictEqual({ page: 1 });
    expect(await at([0, name("XYZ"), "100", 700])).toStrictEqual({ page: 1 });
  });

  it("clamps a point outside the page to its box", async () => {
    expect(await at([0, name("XYZ"), -50, 900])).toStrictEqual({ page: 1, pos: { x: 0, y: 0 } });
    expect(await at([0, name("XYZ"), 1000, -10])).toStrictEqual({ page: 1, pos: { x: 1, y: 1 } });
  });

  it("still goes to the page when the page cannot be read", async () => {
    expect(await at([3, name("XYZ"), 100, 700], 0, { pages: { 4: "reject" } })).toStrictEqual({ page: 4 });
  });

  it("still goes to the page, with no point, when the page's viewport cannot be computed", async () => {
    const broken = { pageNumber: 1, rotate: 0, getViewport: () => { throw new Error("bad box"); } } as unknown as PdfPage;
    expect(await at([0, name("XYZ"), 100, 700], 0, { pages: { 1: broken } })).toStrictEqual({ page: 1 });
  });

  it("resolves a named destination to its point", async () => {
    expect(await at("chap2", 0, { names: { chap2: [REF, name("XYZ"), 100, 700, null] } }))
      .toEqual({ page: 3, pos: { x: 100 / 612, y: 92 / 792 } });
  });
});

describe("makeFollower", () => {
  /** Fake side effects, each recorded. `send` decides what the intent gives back; `copyFails` makes the clipboard reject;
   *  `clock.t` is the time `now()` reads; `open.v` false means another document has been opened since. */
  function deps(o: { send?: () => Promise<SendResult>; copyFails?: boolean; f?: Fake; clock?: { t: number }; open?: { v: boolean } } = {}) {
    const clock = o.clock ?? { t: 0 }, open = o.open ?? { v: true };
    const d = {
      doc: fakeDoc(o.f).doc,
      rotation: (): Rotation => 0,
      now: () => clock.t,
      current: () => open.v,
      goto: vi.fn(),
      run: vi.fn(),
      openUrl: vi.fn(o.send ?? (async (): Promise<SendResult> => ({ ok: true, status: "opened" }))),
      copy: vi.fn(async () => { if (o.copyFails) throw new Error("denied"); }),
      toast: vi.fn(),
      notice: vi.fn(),
    } satisfies FollowDeps;
    return d;
  }
  /** One follow through a fresh follower, as the first link followed in a newly opened document. */
  const followLink = (t: LinkTarget, d: FollowDeps) => makeFollower(d)(t);
  const URL_ = "https://example.com/a";
  const quiet = (d: ReturnType<typeof deps>, except: (keyof ReturnType<typeof deps>)[] = []) => {
    for (const k of ["goto", "run", "openUrl", "copy", "toast", "notice"] as const) {
      if (!except.includes(k)) expect(d[k], k).not.toHaveBeenCalled();
    }
  };

  it("goes to a destination's page and point", async () => {
    const d = deps();
    await followLink({ kind: "dest", dest: [REF, name("XYZ"), 100, 700, null] }, d);
    expect(d.goto).toHaveBeenCalledExactlyOnceWith(3, { x: 100 / 612, y: 92 / 792 });
    quiet(d, ["goto"]);
  });

  it("goes to a destination with no point with no pos", async () => {
    const d = deps();
    await followLink({ kind: "dest", dest: [1, name("Fit")] }, d);
    expect(d.goto).toHaveBeenCalledExactlyOnceWith(2, undefined);
  });

  it("uses the reader's rotation for the point", async () => {
    const d = { ...deps(), rotation: (): Rotation => 90 };
    await followLink({ kind: "dest", dest: [0, name("XYZ"), 100, 700, null] }, d);
    expect(d.goto).toHaveBeenCalledExactlyOnceWith(1, { x: 700 / 792, y: 100 / 612 });
  });

  it("places the point for the rotation when the destination has resolved, not the one at the click", async () => {
    let rotation: Rotation = 0;
    let give: ((dest: unknown[]) => void) | undefined;
    const lookup = () => new Promise<unknown[] | null>((resolve) => { give = resolve; });
    const d = { ...deps({ f: { getDestination: lookup } }), rotation: () => rotation };
    const going = followLink({ kind: "dest", dest: "chap2" }, d);
    rotation = 90; // the reader turns while the name is being looked up
    expect(give).toBeDefined();
    give!([0, name("XYZ"), 100, 700, null]);
    await going;
    // At 90, (100, 700) shows at (700 / 792, 100 / 612); at 0 it would be (100 / 612, 92 / 792).
    expect(d.goto).toHaveBeenCalledExactlyOnceWith(1, { x: 700 / 792, y: 100 / 612 });
  });

  it.each([[[0]], [null]])("ignores an older destination after a later click lands: %j", async (reply) => {
    let finish!: (dest: unknown[] | null) => void;
    const slow = new Promise<unknown[] | null>(resolve => { finish = resolve; });
    const d = deps({ f: { getDestination: () => slow } });
    const follow = makeFollower(d);
    const older = follow({ kind: "dest", dest: "loading chapter" });
    await follow({ kind: "dest", dest: [2, name("Fit")] });
    finish(reply);
    await older;
    expect(d.goto).toHaveBeenCalledExactlyOnceWith(3, undefined);
    expect(d.toast).not.toHaveBeenCalled();
  });

  it("does not show a missing link notice after the PDF has closed", async () => {
    let finish!: (dest: null) => void;
    const slow = new Promise<null>(resolve => { finish = resolve; });
    const open = { v: true };
    const d = deps({ open, f: { getDestination: () => slow } });
    const older = followLink({ kind: "dest", dest: "loading chapter" }, d);
    open.v = false;
    finish(null);
    await older;
    quiet(d);
  });

  it("toasts and does not move for a destination that cannot be resolved", async () => {
    for (const dest of [[99], "missing", { evil: true }, [-1]]) {
      const d = deps();
      await followLink({ kind: "dest", dest }, d);
      expect(d.toast).toHaveBeenCalledExactlyOnceWith(MISSING_TARGET);
      quiet(d, ["toast"]);
    }
    expect(MISSING_TARGET).toBe("That link's target is missing");
  });

  it("runs a named action's command", async () => {
    for (const action of ["next", "prev", "first", "last"] as const) {
      const d = deps();
      await followLink({ kind: "action", action }, d);
      expect(d.run).toHaveBeenCalledExactlyOnceWith(action);
      quiet(d, ["run"]);
    }
  });

  it("sends open.url for a web link and does nothing more when it opens", async () => {
    const d = deps({ send: async () => ({ ok: true }) });
    await followLink({ kind: "url", url: URL_ }, d);
    expect(d.openUrl).toHaveBeenCalledExactlyOnceWith(URL_);
    quiet(d, ["openUrl"]);
  });

  it("does nothing more when the person closed the chooser", async () => {
    const d = deps({ send: async () => ({ ok: false, status: "cancelled" }) });
    await followLink({ kind: "url", url: URL_ }, d);
    quiet(d, ["openUrl"]);
  });

  it("copies the link and says so when the send fails in any other way", async () => {
    const fails: [string, () => Promise<SendResult>][] = [
      ["none", async () => ({ ok: false, status: "none" })],
      ["error", async () => ({ ok: false, status: "error" })],
      ["denied", async () => ({ ok: false, status: "denied" })],
      ["no status", async () => ({ ok: false })],
      ["a rejection", () => Promise.reject(new Error("no shell"))],
    ];
    for (const [why, send] of fails) {
      const d = deps({ send });
      await followLink({ kind: "url", url: URL_ }, d);
      expect(d.copy, why).toHaveBeenCalledExactlyOnceWith(URL_);
      expect(d.toast, why).toHaveBeenCalledExactlyOnceWith(LINK_COPIED);
      quiet(d, ["openUrl", "copy", "toast"]);
    }
    expect(LINK_COPIED).toBe("Link copied");
  });

  it("shows the link in the notice when the copy fails too", async () => {
    const d = deps({ send: async () => ({ ok: false, status: "none" }), copyFails: true });
    await followLink({ kind: "url", url: URL_ }, d);
    expect(d.notice).toHaveBeenCalledExactlyOnceWith(URL_);
    quiet(d, ["openUrl", "copy", "notice"]);
  });

  it("copies a mail address and says so, or shows it when the copy fails", async () => {
    const d = deps();
    await followLink({ kind: "mail", address: "a@example.com" }, d);
    expect(d.copy).toHaveBeenCalledExactlyOnceWith("a@example.com");
    expect(d.toast).toHaveBeenCalledExactlyOnceWith(ADDRESS_COPIED);
    quiet(d, ["copy", "toast"]);
    expect(ADDRESS_COPIED).toBe("Address copied");
    const e = deps({ copyFails: true });
    await followLink({ kind: "mail", address: "a@example.com" }, e);
    expect(e.notice).toHaveBeenCalledExactlyOnceWith("a@example.com");
    quiet(e, ["copy", "notice"]);
  });

  it.each(["mail resolves", "web fallback rejects"] as const)("does not show old clipboard feedback after another PDF opens (%s)", async mode => {
    const open = { v: true };
    const d = deps({ open, send: async () => ({ ok: false, status: "none" }) });
    let resolveCopy: () => void = () => { throw new Error("missing clipboard write"); };
    let rejectCopy: (error: Error) => void = () => { throw new Error("missing clipboard write"); };
    d.copy.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      resolveCopy = resolve;
      rejectCopy = reject;
    }));
    const target: LinkTarget = mode === "mail resolves" ? { kind: "mail", address: "a@example.com" } : { kind: "url", url: URL_ };
    const followed = makeFollower(d)(target);
    await vi.waitFor(() => expect(d.copy).toHaveBeenCalledOnce());
    open.v = false;
    if (mode === "mail resolves") resolveCopy();
    else rejectCopy(new Error("synthetic clipboard refusal"));
    await followed;
    expect(d.toast).not.toHaveBeenCalled();
    expect(d.notice).not.toHaveBeenCalled();
  });

  // Only a web link waits on a pending send, and only for the hold window.
  const never = () => new Promise<SendResult>(() => {});

  it("drops a second web link while one's send is pending, and takes one after it settles", async () => {
    let answer!: (r: SendResult) => void;
    const d = deps({ send: () => new Promise<SendResult>((r) => { answer = r; }) });
    const follow = makeFollower(d);
    const first = follow({ kind: "url", url: URL_ });
    const second = follow({ kind: "url", url: URL_ }); // not awaited: unguarded, it would wait on its own send
    expect(d.openUrl).toHaveBeenCalledTimes(1);
    quiet(d, ["openUrl"]);
    answer({ ok: true });
    await first; await second;
    const third = follow({ kind: "url", url: URL_ });
    expect(d.openUrl).toHaveBeenCalledTimes(2);
    answer({ ok: true });
    await third;
  });

  it("follows a destination, a named action and a mail link while a web link's send never settles", async () => {
    const d = deps({ send: never });
    const follow = makeFollower(d);
    void follow({ kind: "url", url: URL_ });
    await follow({ kind: "dest", dest: [0] });
    await follow({ kind: "action", action: "next" });
    await follow({ kind: "mail", address: "a@example.com" });
    expect(d.goto).toHaveBeenCalledExactlyOnceWith(1, undefined);
    expect(d.run).toHaveBeenCalledExactlyOnceWith("next");
    expect(d.copy).toHaveBeenCalledExactlyOnceWith("a@example.com");
    expect(d.toast).toHaveBeenCalledExactlyOnceWith(ADDRESS_COPIED);
    expect(d.openUrl).toHaveBeenCalledTimes(1);
  });

  it("does not replace an address just copied with a delayed fallback for an older web link", async () => {
    const clock = { t: 0 };
    let answer: (r: SendResult) => void = () => { throw new Error("web link was not sent"); };
    const d = deps({ send: () => new Promise<SendResult>((resolve) => { answer = resolve; }), clock });
    const follow = makeFollower(d);
    const old = follow({ kind: "url", url: URL_ });
    await follow({ kind: "mail", address: "a@example.com" });
    clock.t = SEND_HOLD_MS - 1;
    answer({ ok: false, status: "none" });
    await old;
    expect(d.copy).toHaveBeenCalledExactlyOnceWith("a@example.com");
    expect(d.toast).toHaveBeenCalledExactlyOnceWith(ADDRESS_COPIED);
    expect(d.notice).not.toHaveBeenCalled();
  });

  it.each(["copied", "denied"])("ignores older clipboard feedback after a newer address was copied (%s)", async (olderResult) => {
    const d = deps({ send: async () => ({ ok: false, status: "none" }) });
    let finish: () => void = () => { throw new Error("missing older clipboard write"); };
    d.copy.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      finish = () => olderResult === "copied" ? resolve() : reject(new Error("synthetic clipboard refusal"));
    }));
    const follow = makeFollower(d);
    const old = follow({ kind: "url", url: URL_ });
    await vi.waitFor(() => expect(d.copy).toHaveBeenCalledExactlyOnceWith(URL_));
    await follow({ kind: "mail", address: "a@example.com" });
    finish();
    await old;
    expect(d.copy.mock.calls).toEqual([[URL_], ["a@example.com"]]);
    expect(d.toast).toHaveBeenCalledExactlyOnceWith(ADDRESS_COPIED);
    expect(d.notice).not.toHaveBeenCalled();
  });

  it("drops a second web link inside the hold window and sends one at the window's end or later", async () => {
    expect(SEND_HOLD_MS).toBe(10_000);
    const clock = { t: 1_000 };
    const d = deps({ send: never, clock });
    const follow = makeFollower(d);
    void follow({ kind: "url", url: URL_ });
    clock.t = 1_000 + SEND_HOLD_MS - 1;
    void follow({ kind: "url", url: "https://example.com/b" });
    expect(d.openUrl).toHaveBeenCalledTimes(1);
    clock.t = 1_000 + SEND_HOLD_MS;
    void follow({ kind: "url", url: "https://example.com/c" });
    expect(d.openUrl).toHaveBeenCalledTimes(2);
    expect(d.openUrl).toHaveBeenLastCalledWith("https://example.com/c");
    // The window runs from the newest send, so a third link right after it is dropped, and one a window later is sent.
    void follow({ kind: "url", url: "https://example.com/d" });
    expect(d.openUrl).toHaveBeenCalledTimes(2);
    clock.t = 1_000 + 3 * SEND_HOLD_MS;
    void follow({ kind: "url", url: "https://example.com/e" });
    expect(d.openUrl).toHaveBeenCalledTimes(3);
  });

  it("ignores a send that fails after the hold window: no copy, no notice, no toast", async () => {
    for (const late of [SEND_HOLD_MS, SEND_HOLD_MS + 60_000]) {
      const clock = { t: 0 };
      let fail!: (e: Error) => void;
      const d = deps({ send: () => new Promise<SendResult>((_, no) => { fail = no; }), clock });
      const sent = makeFollower(d)({ kind: "url", url: URL_ });
      clock.t = late;
      fail(new Error("timed out"));
      await sent;
      quiet(d, ["openUrl"]);
    }
  });

  it("handles a send that fails inside the hold window as before: copies the link", async () => {
    const clock = { t: 0 };
    let answer!: (r: SendResult) => void;
    const d = deps({ send: () => new Promise<SendResult>((r) => { answer = r; }), clock });
    const sent = makeFollower(d)({ kind: "url", url: URL_ });
    clock.t = SEND_HOLD_MS - 1;
    answer({ ok: false, status: "none" });
    await sent;
    expect(d.copy).toHaveBeenCalledExactlyOnceWith(URL_);
    expect(d.toast).toHaveBeenCalledExactlyOnceWith(LINK_COPIED);
  });

  it("ignores an older send's late result, since a newer send can only start after the older one's hold window", async () => {
    const clock = { t: 0 };
    const answers: ((r: SendResult) => void)[] = [];
    const d = deps({ send: () => new Promise<SendResult>((r) => { answers.push(r); }), clock });
    const follow = makeFollower(d);
    const old = follow({ kind: "url", url: URL_ });
    clock.t = SEND_HOLD_MS;
    const fresh = follow({ kind: "url", url: "https://example.com/b" });
    answers[0]!({ ok: false, status: "none" });
    await old;
    quiet(d, ["openUrl"]);
    answers[1]!({ ok: false, status: "none" });
    await fresh;
    expect(d.copy).toHaveBeenCalledExactlyOnceWith("https://example.com/b");
  });

  it("keeps one document's pending send to that document, and ignores its late failure once another is open", async () => {
    const open = { v: true };
    let fail!: (e: Error) => void;
    const a = deps({ send: () => new Promise<SendResult>((_, no) => { fail = no; }), open });
    const sent = makeFollower(a)({ kind: "url", url: URL_ });
    open.v = false; // another document opened: it gets its own follower
    const b = deps();
    await makeFollower(b)({ kind: "url", url: "https://example.com/b" });
    expect(b.openUrl).toHaveBeenCalledExactlyOnceWith("https://example.com/b");
    fail(new Error("no shell"));
    await sent;
    quiet(a, ["openUrl"]);
  });

  it("takes a follow after a send that rejected", async () => {
    const d = deps({ send: () => Promise.reject(new Error("no")) });
    const follow = makeFollower(d);
    await follow({ kind: "url", url: URL_ });
    await follow({ kind: "url", url: URL_ });
    expect(d.openUrl).toHaveBeenCalledTimes(2);
  });

  it("resolves with the missing-target toast when the destination's kind entry throws", async () => {
    const kind = { get name(): string { throw new Error("hostile getter"); } };
    const d = deps();
    await expect(followLink({ kind: "dest", dest: [0, kind, 100, 700] }, d)).resolves.toBeUndefined();
    expect(d.toast).toHaveBeenCalledExactlyOnceWith(MISSING_TARGET);
    quiet(d, ["toast"]);
  });

  it("never sends an intent for a mail, destination or action target", async () => {
    const d = deps();
    await followLink({ kind: "mail", address: "a@example.com" }, d);
    await followLink({ kind: "dest", dest: [0, name("Fit")] }, d);
    await followLink({ kind: "dest", dest: [99] }, d);
    await followLink({ kind: "action", action: "last" }, d);
    expect(d.openUrl).not.toHaveBeenCalled();
  });
});
