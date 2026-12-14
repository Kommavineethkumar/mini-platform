// Round two hundred and ninety-six: the Checkpoints widget (sidebar and Dashboard) names each checkpoint in its subtitle, and
// a name can be whatever `label` the Agent passed to `files.checkpoint.create.v1`, so the subtitle is drawn with a card or
// routing number masked. The checkpoint, `files.checkpoint.list.v1`'s answer and the widget's ids and open params are as before.
import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

describe("the Checkpoints widget", () => {
  it("masks a card or routing number in a checkpoint's name and keeps the rest as Files keeps it", async () => {
    const { ctx } = fakeCtx({ "pay.md": "one", "bank.md": "two", "notes.md": "three" });
    const card = await worker["files.checkpoint.create.v1"]({ path: "pay.md", label: "From the page: card 4242 4242 4242 4242" }, ctx);
    const routing = await worker["files.checkpoint.create.v1"]({ path: "bank.md", label: "021000021" }, ctx);
    const plain = await worker["files.checkpoint.create.v1"]({ path: "notes.md", label: "Before agent edit" }, ctx);
    const w = await worker["files.widget.checkpoints.v1"]({}, ctx);
    expect(checkWidgetData(w)).toBeNull();
    if (w.kind !== "list") throw new Error("expected a list");
    type Item = { id: string; title: string; subtitle?: string };
    const byId = new Map(((w.items ?? []) as Item[]).map((i) => [i.id, i]));
    expect(byId.get(card.checkpoint.id)?.subtitle).toBe("From the page: card •••• 4242");
    expect(byId.get(routing.checkpoint.id)?.subtitle).toBe("•••••• 021");
    expect(byId.get(plain.checkpoint.id)?.subtitle).toBe("Before agent edit");
    expect(byId.get(card.checkpoint.id)).toMatchObject({ title: "pay.md", icon: "history", open: { app: "dev.mini.files", view: "main", params: { checkpoints: true, path: "pay.md" } } });
    expect(JSON.stringify(w)).not.toMatch(/4242 4242|021000021/);
    // What Files keeps and answers is the name as written.
    const { checkpoints } = await worker["files.checkpoint.list.v1"]({}, ctx);
    expect(checkpoints.map((c) => c.label).sort()).toEqual(["021000021", "Before agent edit", "From the page: card 4242 4242 4242 4242"]);
  });

  it("keeps its preview valid", () => {
    const def = manifest.widgets?.find((x: { id: string }) => x.id === "checkpoints");
    expect(def).toBeTruthy();
    expect(checkWidgetData(def?.preview)).toBeNull();
  });
});
