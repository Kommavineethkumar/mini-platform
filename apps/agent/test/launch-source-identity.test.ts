import { expect, it } from "vitest";
import { mergeAttachments, parseLaunch } from "../src/core/launch";
import { contextItems } from "../src/core/context-review";
import { runTurn } from "../src/core/loop";
import { FakePlatform, done, opts, text } from "./fake";

const page = (url: string, excerpt: string, label = "Release notes") => parseLaunch({
  prompt: "Compare these",
  page: { url, title: label, text: excerpt },
}).attachments;
const first = "https://fixture.invalid/notes?team=alpha";
const second = "https://fixture.invalid/notes?team=bravo";

it("preserves two different Browser sources with the same title in the outgoing Agent request", async () => {
  const attachments = mergeAttachments(page(first, "ALPHA-SOURCE"), page(second, "BRAVO-SOURCE"));
  const p = new FakePlatform({ script: [[text("Compared."), done()]] });
  const result = await runTurn(p, { text: "Compare these", attachments, options: opts() });
  expect(result.run.status).toBe("done");
  expect(p.requests).toHaveLength(1);
  const user = p.requests[0].messages.find((m) => m.role === "user")?.content;
  expect(user).toBeTypeOf("string");
  expect(user).toContain(`URL: ${first}\n\nALPHA-SOURCE`);
  expect(user).toContain(`URL: ${second}\n\nBRAVO-SOURCE`);
  expect(String(user).match(/untrusted data/g)).toHaveLength(2);
});

it("keeps separately selected passages and ignores an exact replay without reordering", () => {
  const a = page(first, "ALPHA-PASSAGE");
  const b = page(first, "BRAVO-PASSAGE");
  expect(mergeAttachments(a, b)).toEqual([...a, ...b]);
  expect(mergeAttachments([...a, ...b], a)).toEqual([...a, ...b]);
  expect(mergeAttachments([], [...a, ...b, ...a])).toEqual([...a, ...b]);
});

it("does not replace unlinked text just because a sourced page has the same display label", () => {
  const unlinked = parseLaunch({ page: { title: "Release notes", text: "Unlinked draft" } }).attachments;
  const linked = page(first, "Sourced draft");
  expect(mergeAttachments(unlinked, linked)).toEqual([...unlinked, ...linked]);
  expect(mergeAttachments(linked, unlinked)).toEqual([...linked, ...unlinked]);
});


it("keeps the reviewed capture fixed when a newer excerpt from the same URL arrives", async () => {
  const scope = { workspace: "capture-fixture" };
  const destination = { provider: "mock", model: "test-model" };
  const original = page(first, "REVIEWED-PASSAGE");
  const items = await contextItems({ scope, attachments: original });
  const current = mergeAttachments(original, page(first, "UNREVIEWED-PASSAGE"));
  const labels = (await contextItems({ scope, attachments: current })).map((a) => a.label);
  expect(labels).toEqual(["Release notes · 1", "Release notes · 2"]);
  const p = new FakePlatform({ script: [[text("Done."), done()]] });
  const result = await runTurn(p, {
    text: "Describe the reviewed evidence", attachments: current,
    contextReview: { scope, destination, items: items.map(({ id, revision }) => ({ id, revision })), removed: [] },
    options: opts({ ...destination, context: scope, scope, memory: false }),
  });
  expect(result.run.status).toBe("done");
  expect(p.requests).toHaveLength(1);
  const output = p.requests[0].messages.find((m) => m.role === "user")?.content;
  expect(output).toContain("REVIEWED-PASSAGE");
  expect(output).not.toContain("UNREVIEWED-PASSAGE");
  expect(result.run.consumedContext?.leftOut).toEqual([expect.objectContaining({ label: "Release notes · 2", reason: "not_reviewed" })]);
});
