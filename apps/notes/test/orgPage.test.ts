// A note published as an organisation page (src/orgPage.ts): what is asked of the Portal, what is kept beside the note, and
// what the person is told when it does not work. Who the Portal answers is tested in apps/portal/src/orgPages.test.ts.
import { describe, expect, it, vi } from "vitest";
import { PUBLISH, TAKE_DOWN, pageRecordKey, pageView, publishNote, readPageRecord, takeDownNote, textMark, type PageDeps } from "../src/orgPage";

const NOTE = { id: "n_1", title: "Time off", text: "# Time off\nAsk your lead." };
const ORG = "acct_1/org_9";
function deps(answer: unknown = { status: "ok", output: { pageId: "snap_1", revision: 1 }, invocation: "i" }) {
  const store = new Map<string, unknown>();
  const call = vi.fn(async (_action: string, _input: unknown) => { if (answer instanceof Error) throw answer; return answer as never; });
  const d: PageDeps = { kv: { get: async <T,>(k: string) => store.get(k) as T, set: async (k, v) => { store.set(k, structuredClone(v)); }, delete: async (k) => { store.delete(k); } }, call, now: () => 5 };
  return { d, call, store };
}

describe("publishing", () => {
  it("sends the title and the text, and keeps which page the note became", async () => {
    const t = deps();
    const r = await publishNote(t.d, NOTE, ORG, null);
    expect(t.call).toHaveBeenCalledTimes(1);
    expect(t.call).toHaveBeenCalledWith(PUBLISH, { title: "Time off", content: NOTE.text }, undefined);
    expect(r).toEqual({ pageId: "snap_1", revision: 1, org: ORG, at: 5, text: textMark(NOTE.text) });
    expect(await readPageRecord(t.d, "n_1", ORG)).toEqual(r);
  });
  it("brings the same page up to date from the revision last published", async () => {
    const t = deps({ status: "ok", output: { pageId: "snap_1", revision: 3 }, invocation: "i" });
    const was = { pageId: "snap_1", revision: 2, org: ORG, at: 1, text: "old" };
    expect((await publishNote(t.d, NOTE, ORG, was)).revision).toBe(3);
    expect(t.call.mock.calls[0]?.[1]).toMatchObject({ pageId: "snap_1", revision: 2 });
  });
  it("keeps nothing when it did not work, and says why in plain words", async () => {
    for (const [answer, words] of [
      [{ status: "denied", error: { code: "conflict", message: "worker_error: Someone changed this page since you last published it." }, invocation: "i" }, /^Someone changed this page/],
      [{ status: "pending", request: "r", invocation: "i" }, /waiting for your OK/],
      [Object.assign(new Error("x"), { code: "not_found" }), /Portal app is not installed/],
      [{ status: "ok", output: {}, invocation: "i" }, /cannot read/],
    ] as const) {
      const t = deps(answer);
      await expect(publishNote(t.d, NOTE, ORG, null)).rejects.toThrow(words);
      expect(t.store.size).toBe(0);
    }
  });
  it("another organisation's page is not this one's", async () => {
    const t = deps();
    await publishNote(t.d, NOTE, ORG, null);
    expect(await readPageRecord(t.d, "n_1", "acct_1/org_other")).toBeNull();
    expect(await readPageRecord(t.d, "n_1", undefined)).toBeNull();
    t.store.set(pageRecordKey("n_1"), { pageId: 4 });
    expect(await readPageRecord(t.d, "n_1", ORG)).toBeNull();
  });
});

describe("taking down", () => {
  it("forgets the page once the Portal took it down, and only then", async () => {
    const t = deps({ status: "ok", output: { ok: true }, invocation: "i" });
    const was = { pageId: "snap_1", revision: 2, org: ORG, at: 1, text: "old" };
    t.store.set(pageRecordKey("n_1"), was);
    await takeDownNote(t.d, "n_1", was);
    expect(t.call).toHaveBeenCalledTimes(1);
    expect(t.call).toHaveBeenCalledWith(TAKE_DOWN, { pageId: "snap_1" }, undefined);
    expect(t.store.size).toBe(0);
    const no = deps({ status: "denied", error: { code: "forbidden", message: "Your role cannot." }, invocation: "i" });
    no.store.set(pageRecordKey("n_1"), was);
    await expect(takeDownNote(no.d, "n_1", was)).rejects.toThrow("Your role cannot.");
    expect(no.store.size).toBe(1);
  });
  it("opens the page in the Portal by its id alone", () => {
    expect(pageView("snap_1")).toEqual({ app: "dev.mini.portal", view: "main", params: { section: "shared", page: "snap_1" } });
  });
});
