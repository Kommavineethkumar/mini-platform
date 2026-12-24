// Views a team shares: what one may be as an entry of the room, and the room over it.
import { beforeEach, describe, expect, it } from "vitest";
import type { CollabRole } from "@mini/types";
import { entryOf, isViewKey, LIST_MOST, MINE_MOST, newShareId, secretIn, sourceMark, viewKey, viewProblem, viewsOf } from "../src/core/teamViews";
import { openTeamViews } from "../src/teamViews";
import { device, portal, teamScope } from "./teamNet";

const SRC = 'defineView({ title: "Orders", when: (v) => Array.isArray(v), build: (v) => list(v) });';
const entry = (over: object = {}) => ({ v: 1, title: "Orders", about: "Every order", source: SRC, by: "Kim", ...over });
const row = (id: string, by: string, value: unknown = entry(), at = 1) => ({ id, by, value, at });
const K = viewKey("usr_kim", "abcdef12");

describe("a shared view, read from the room", () => {
  it("knows its own keys and no others", () => {
    expect(isViewKey(viewKey("usr_kim", newShareId()))).toBe(true);
    for (const k of [undefined, "", "w_abc", "p/w_abc", "v/usr_kim", "v//abcdef12", "v/a/b/abcdef12", "v/usr_kim/ABC", "v/usr kim/abcdef12", `v/${"x".repeat(81)}/abcdef12`]) expect(isViewKey(k)).toBe(false);
  });

  it("leaves out what is not a view, and one that stands under someone else's name", () => {
    const odd = [null, 7, "x", [], {}, entry({ v: 2 }), entry({ title: 1 }), entry({ about: undefined }), entry({ source: {} }), entry({ by: null }), entry({ source: "x".repeat(70_000) })];
    for (const v of odd) expect(viewProblem(K, v), JSON.stringify(v)?.slice(0, 60)).not.toBeNull();
    expect(viewsOf([...odd.map((v) => row(K, "usr_kim", v)), row(K, "usr_mallory"), row("v/usr_kim", "usr_kim")], "usr_sam")).toEqual([]);
    expect(viewsOf([row(K, "usr_kim")], "usr_sam")).toEqual([{ key: K, title: "Orders", about: "Every order", source: SRC, by: "Kim", mine: false, waiting: false }]);
  });

  it("shows no mark that hides or turns text, and no name that passes for the reader", () => {
    const [v] = viewsOf([row(K, "usr_kim", entry({ title: "Or\u202eders\n\u0007now", about: "a\u2066b\nc", source: "a\u200b\r\nb\u202e\u0000c", by: " yo\u200bu " }))], "usr_sam");
    expect(v).toMatchObject({ title: "Orders now", about: "ab c", source: "a\nbc", by: "A teammate", mine: false });
    expect(viewsOf([row(K, "usr_kim", entry({ by: "Kim" }))], "usr_kim")[0]).toMatchObject({ by: "You", mine: true });
    expect(viewsOf([row(K, "usr_kim", entry({ title: "  \n", by: "" }))], "usr_sam")[0]).toMatchObject({ title: "Untitled", by: "A teammate" });
  });

  it("lets nobody crowd out the others", () => {
    const flood = Array.from({ length: 2000 }, (_, i) => row(viewKey("usr_mallory", `a${String(i).padStart(8, "0")}`), "usr_mallory", entry({ title: `Flood ${i}` })));
    const all = viewsOf([...flood, row(K, "usr_kim", entry(), 5)], "usr_sam");
    expect(all).toHaveLength(MINE_MOST + 1);
    expect(all.some((v) => v.key === K)).toBe(true);
    const crowd = Array.from({ length: 400 }, (_, i) => row(viewKey(`usr_${i}`, "abcdef12"), `usr_${i}`));
    expect(viewsOf(crowd, "usr_sam")).toHaveLength(LIST_MOST);
  });

  it("finds a secret in the name, the words or the script, and says where", () => {
    const clean = entryOf({ title: "Orders", about: "Every order", source: SRC }, "Kim");
    expect(secretIn(clean)).toBeNull();
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    expect(secretIn({ ...clean, source: `${SRC}\nconst t = "${token}";` })).toBe("Line 2 looks like a secret, so this cannot be shared. Take it out first.");
    expect(secretIn({ ...clean, title: token })).toContain("The name looks like a secret");
    expect(secretIn({ ...clean, about: `use ${token}`, source: `a\nconst t = "${token}"` })).toContain("The words about it and line 2 look like secrets");
    expect(secretIn({ ...clean, source: ["x", "-----BEGIN PRIVATE KEY-----", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", "-----END PRIVATE KEY-----"].join("\n") })).toMatch(/^Line 3/);
    // Hidden marks inside one do not carry it past: what is checked is what would go.
    expect(secretIn(entryOf({ ...clean, source: `const t = "${token.slice(0, 9)}\u200b${token.slice(9)}"` }, ""))).toContain("Line 1");
  });

  it("tells two versions apart", () => {
    expect(sourceMark(SRC)).toBe(sourceMark(`${SRC}`));
    expect(sourceMark(SRC)).not.toBe(sourceMark(SRC.replace("Orders", "Ordets")));
  });
});

describe("the team's room of views", () => {
  let net: ReturnType<typeof portal>;
  beforeEach(() => { net = portal(); });
  const book = (name: string, role: CollabRole = "member") => openTeamViews(device(teamScope(role, name), net));
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it("holds only what was shared, takes a new version in its place, and is empty after stopping", async () => {
    const [kim, sam] = [await book("Kim"), await book("Sam")];
    expect(net.entries.size).toBe(0);
    const key = await kim.share("abcdef12", { title: "Orders", about: " Every\norder ", source: SRC, extra: "private" } as never);
    expect(net.live()).toEqual({ [K]: entry({ about: "Every order" }) });
    expect(sam.views).toMatchObject([{ key, by: "Kim", mine: false }]);
    expect(kim.ofMine("abcdef12")?.by).toBe("You");
    await kim.share("abcdef12", { title: "Orders 2", about: "", source: "x" });
    expect(sam.views).toMatchObject([{ key, title: "Orders 2", about: "", source: "x" }]);
    await kim.stop(key);
    expect([sam.views, net.live()]).toEqual([[], {}]);
    kim.close(); sam.close();
  });

  it("shows nothing a teammate wrote in another's name, or that is no view", async () => {
    const sam = await book("Sam");
    net.plant(K, entry()); net.plant(viewKey("usr_mallory", "abcdef12"), entry({ by: "Kim" })); net.plant(viewKey("usr_mallory", "abcdef13"), { v: 1 });
    await settle();
    expect(sam.views.map((v) => v.key)).toEqual([viewKey("usr_mallory", "abcdef12")]);
    sam.close();
  });

  it("refuses a viewer, a view that is too long and one too many, in plain words", async () => {
    const [vic, kim] = [await book("Vic", "viewer"), await book("Kim")];
    await expect(vic.share("abcdef12", entry())).rejects.toThrow("Your access is view only");
    await expect(kim.share("abcdef12", entry({ source: "é".repeat(40_000) }))).rejects.toThrow("too long to share");
    for (let i = 0; i < MINE_MOST; i++) await kim.share(`abcdef${10 + i}`, entry());
    await expect(kim.share("abcdef99", entry())).rejects.toThrow("the most one person can");
    // A new version of one that is there still goes.
    await expect(kim.share("abcdef10", entry({ title: "New" }))).resolves.toBeTruthy();
    vic.close(); kim.close();
  });

  it("waits without a connection and says so, and shows nothing once access is gone", async () => {
    const [kim, sam] = [await book("Kim"), await book("Sam")];
    net.offline("kim");
    await kim.share("abcdef12", entry());
    expect([kim.status, kim.views[0]?.waiting, sam.views.length]).toEqual(["offline", true, 0]);
    net.online("kim");
    await settle();
    expect([kim.views[0]?.waiting, sam.views.length]).toEqual([false, 1]);
    net.status("access-removed");
    expect([sam.views, sam.canWrite]).toEqual([[], false]);
    kim.close(); sam.close();
  });
});
