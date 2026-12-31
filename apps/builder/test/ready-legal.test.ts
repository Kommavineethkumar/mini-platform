// @vitest-environment happy-dom
// Contract desk: what is copied as text.
import { expect, it } from "vitest";
import legal from "../src/core/ready/pages/legal";
import { use } from "./readyHands";

it("copies an answer that came without its day, as from a list or the agent, without a broken date", { timeout: 60_000 }, async () => {
  await use(legal, async (by) => {
    const { contracts, drafts, asks, answers } = by.kept;
    const c = contracts?.add({ contract: "Cleaning", other: "Bright Ltd" }) as { id: string };
    const d = drafts?.add({ contract: c.id, what: "First draft", page: "https://example.com/a" }) as { id: string };
    const a = asks?.add({ draft: d.id, who: "Mina Park" }) as { id: string };
    answers?.add({ ask: a.id, who: "Mina Park", yes: true });
    await by.open("contracts", c.id);
    await by.press("Copy");
    const text = (by.win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value;
    expect(text).not.toContain("Invalid");
    expect(text).toContain("  Mina Park: yes");
  });
});
