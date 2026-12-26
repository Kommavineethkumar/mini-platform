import { expect, it } from "vitest";
import { makeWebApi } from "../src/webApi";

it("lists and calls through the capability, and passes a refusal on as it is", async () => {
  const calls: unknown[] = [];
  const no = Object.assign(new Error("It may have gone through all the same."), { code: "upstream_error", detail: { done: "unknown" } });
  const api = makeWebApi({ cap: async (cap: string, op: string, args: unknown) => { calls.push([cap, op, args]); if (op === "list") return {} as never; if ((args as { call: string }).call === "cancel") throw no; return { data: [1] } as never; } } as never);
  expect(await api.list()).toEqual([]);
  expect((await api.call<number[]>("shop.example", "orders")).data).toEqual([1]);
  await expect(api.call("shop.example", "cancel", { order: 7 })).rejects.toBe(no);
  expect(calls).toEqual([["web.api", "list", {}], ["web.api", "call", { api: "shop.example", call: "orders", input: {} }], ["web.api", "call", { api: "shop.example", call: "cancel", input: { order: 7 } }]]);
});
