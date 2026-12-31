// Two people change the labels of one task at once: both changes are kept, and neither is asked to choose between two lists.
import { expect, it } from "vitest";
import { boardApi, type PortalClient, type TaskPatch } from "../src/portal";

/** The Portal's own rule for labels (task_discussion.rs merge_patch): a list that is neither the one shown nor the one asked for is refused. */
function board(labels: string[], meanwhile?: () => string[] | undefined) {
  const now = { labels, title: "Release" }, sent: TaskPatch[] = [];
  const client = { request: async (_m: string, _p: string, body: TaskPatch) => {
    sent.push(structuredClone(body));
    now.labels = meanwhile?.() ?? now.labels;
    if (body.base && body.labels && `${body.base.labels}` !== `${now.labels}` && `${body.labels}` !== `${now.labels}`) {
      throw Object.assign(new Error("A teammate changed labels. Review the latest task before saving."), { code: "conflict", status: 409, detail: { reason: "field_conflict", field: "labels", current: now.labels } });
    }
    if (body.title === "taken") throw Object.assign(new Error("A teammate changed title."), { code: "conflict", status: 409, detail: { reason: "field_conflict", field: "title", current: "Other" } });
    Object.assign(now, body.labels ? { labels: body.labels } : {}, body.title ? { title: body.title } : {});
    return { task: { id: "t1", ...now } };
  } } as unknown as PortalClient;
  return { now, sent, api: boardApi(client, { account: "a", org: "a/o", workspace: "a/w", project: "a/p" }) };
}

it("keeps a label a teammate added and leaves off the one they took away", async () => {
  const b = board(["Web", "Docs", "Asap"]);
  const saved = await b.api.updateTask("t1", { labels: ["Docs", "Old", "Mine"], title: "Release page", base: { labels: ["Docs", "Old"], title: "Release" } });
  expect(saved).toMatchObject({ labels: ["Web", "Docs", "Asap", "Mine"], title: "Release page" });
});

it("takes a label off that both had, and does not add one twice", async () => {
  const b = board(["Docs", "Old", "web"]);
  await b.api.updateTask("t1", { labels: ["Docs", "Web"], base: { labels: ["Docs", "Old"] } });
  expect(b.now.labels).toEqual(["Docs", "web"]);
});

it("joins again when the labels change once more on the way, and then gives up instead of going on for ever", async () => {
  const later = [undefined, ["Docs", "One", "Two"]], b = board(["Docs", "One"], () => later.shift());
  await b.api.updateTask("t1", { labels: ["Docs", "Mine"], base: { labels: ["Docs"] } });
  expect(b.now.labels).toEqual(["Docs", "One", "Two", "Mine"]);
  let n = 0;
  const busy = board(["Docs"], () => ["Docs", `L${n++}`]);
  await expect(busy.api.updateTask("t1", { labels: ["Docs", "Mine"], base: { labels: ["Docs"] } })).rejects.toMatchObject({ code: "conflict" });
  expect(busy.sent).toHaveLength(4);
});

it("still says so when another part was changed first", async () => {
  const b = board(["Docs", "Asap"]);
  await expect(b.api.updateTask("t1", { labels: ["Docs", "Mine"], title: "taken", base: { labels: ["Docs"] } })).rejects.toMatchObject({ detail: { field: "title" } });
  expect(b.now.labels).toEqual(["Docs", "Asap"]);
});
