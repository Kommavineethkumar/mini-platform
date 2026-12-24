// @vitest-environment happy-dom
// "Send to…" in the Terminal (src/sendTo.ts): exactly what leaves, in a real xterm, and what never does.
import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it } from "vitest";
import { COVERED, SEND_CHARS, SEND_LINES, aroundSelection, coverText, endOf, outputRequest } from "../src/sendTo";
import { seamSession } from "../src/seams";
import type { SessionView } from "../src/sessions";

const view: SessionView = { id: "p1", title: "ana@laptop: ~/work/site", cwd: "/home/ana/work/site", ended: false, exitCode: null, lastExit: 2 };
const TOKEN = `ghp_${"a1B2".repeat(8)}`;

describe("outputRequest", () => {
  it("is a block of the output, named for the session, with the way back to it", () => {
    const r = outputRequest({ text: "a.ts:3 error\n\n", view, session: "p1", exit: 2 });
    expect(r).toEqual({ intent: "share.text", choose: true, data: {
      text: "```\na.ts:3 error\n```\n\nThe command ended with exit code 2.", title: "Output from site", back: { view: "main", params: { sessionId: "p1", seam: true } },
    } });
    expect(seamSession(r?.data.back?.params)).toBe("p1");
    // Not who or which computer, and not the folder's path.
    expect(JSON.stringify(r)).not.toMatch(/ana|laptop|\/home/);
  });
  it("is nothing when there is no output, and says nothing of a command that went well", () => {
    expect(outputRequest({ text: " \n", session: "p1" })).toBeNull();
    expect(outputRequest({ text: "ok", session: "p1", exit: 0 })?.data.text).toBe("```\nok\n```");
  });
  it("covers what looks like a secret whether or not the lab covers it on screen, and says so", () => {
    const key = ["-----BEGIN PRIVATE KEY-----", ...Array.from({ length: 4 }, () => "Ab1/".repeat(16)), "-----END PRIVATE KEY-----"].join("\n");
    const { text } = outputRequest({ text: `token ${TOKEN}\nPASSWORD=hunter2hunter\n${key}\ndone`, session: "p1" })?.data ?? { text: "" };
    expect(text).toBe(`\`\`\`\ntoken ${COVERED}\nPASSWORD=${COVERED}\n-----BEGIN PRIVATE KEY-----\n${COVERED}\n-----END PRIVATE KEY-----\ndone\n\`\`\`\n\nWhat looked like a secret was covered.`);
  });
  it("keeps the end of long output, and says how much was left out", () => {
    const long = Array.from({ length: SEND_LINES + 20 }, (_, i) => `row ${i}`).join("\n");
    const { text } = outputRequest({ text: long, session: "p1" })?.data ?? { text: "" };
    expect(text).toMatch(/^```\nrow 20\n/);
    expect(text).toMatch(/row 319\n```\n\nThe first 20 lines were left out\.$/);
    expect(endOf("x".repeat(SEND_CHARS + 5)).text).toHaveLength(SEND_CHARS);
    expect(endOf(`a\n${"y".repeat(SEND_CHARS - 1)}`)).toEqual({ text: "y".repeat(SEND_CHARS - 1), left: 1 });
  });
});

describe("a selection in the terminal", () => {
  let term: Terminal | undefined;
  afterEach(() => { term?.dispose(); term = undefined; document.body.replaceChildren(); });
  const screen = async (text: string, cols = 40) => {
    const t = new Terminal({ cols, rows: 10, allowProposedApi: true });
    term = t;
    const el = document.createElement("div");
    document.body.append(el);
    t.open(el);
    await new Promise<void>((r) => t.write(text, r));
    return t;
  };
  const picked = (t: Terminal) => coverText(t.getSelection(), aroundSelection(t));

  it("covers a value that was selected without its name", async () => {
    const t = await screen("run API_KEY=plainvalue123 next\r\nfine");
    t.select(12, 0, 13);
    expect(t.getSelection()).toBe("plainvalue123");
    expect(picked(t)).toEqual({ text: COVERED, covered: true });
    t.select(16, 0, 14);
    expect(t.getSelection()).toBe("nvalue123 next");
    expect(picked(t).text).toBe(`${COVERED} next`);
  });
  it("reads a long line over its rows, and leaves other words alone", async () => {
    const t = await screen(`hello ${TOKEN} bye\r\nlast line`, 20);
    t.select(0, 1, 20);
    expect(picked(t).text).toBe(COVERED);
    t.selectLines(0, 3);
    expect(picked(t).text).toBe(`hello ${COVERED} bye\nlast line`);
    t.select(0, 3, 9);
    expect(picked(t)).toEqual({ text: t.getSelection(), covered: false });
  });
  it("covers a key whose first line was not selected", async () => {
    const t = await screen("-----BEGIN PRIVATE KEY-----\r\nAb1/Ab1/Ab1/Ab1/\r\nAb1/Ab1=\r\n-----END PRIVATE KEY-----\r\n");
    t.select(0, 1, 60);
    expect(picked(t).text.startsWith(COVERED)).toBe(true);
    expect(picked(t).text).not.toContain("Ab1/");
  });
  it("covers the whole of a block's line when the line it was cut from holds a secret", () => {
    expect(coverText("mple\nfine", { full: ["KEY_TOKEN=simple99", "xxxxxfine"], at: 3 }).text).toBe(`${COVERED}\nfine`);
  });
});
