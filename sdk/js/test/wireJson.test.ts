// Text an app cuts to a length can end in half an emoji. The host refuses JSON that holds one, so the whole save failed.
import { describe, expect, it } from "vitest";
import { HostClient } from "../src/http";
import { wireJson } from "../src/wireJson";

describe("wireJson", () => {
  it("sends half an emoji as U+FFFD, and everything else as it is", () => {
    expect(wireJson({ title: "Plan 🚀".slice(0, 6), items: ["🚀".slice(1), "🚀 done", 3, null] })).toBe('{"title":"Plan \ufffd","items":["\ufffd","🚀 done",3,null]}');
    expect(wireJson({ a: "🚀設計", code: "\\ud83d" })).toBe(JSON.stringify({ a: "🚀設計", code: "\\ud83d" }));
    expect(wireJson(undefined)).toBeUndefined();
  });

  it("is how a request to the host is written", async () => {
    let sent = "";
    const host = new HostClient("http://127.0.0.1:1", "t", async (_url, init) => { sent = String(init?.body); return new Response("{}"); });
    await host.raw("POST", "/api/v1/cap/storage.kv/set", { key: "k", value: "🚀".slice(0, 1) });
    expect(sent).toBe('{"key":"k","value":"\ufffd"}');
  });
});
