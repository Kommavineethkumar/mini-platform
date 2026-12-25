// @vitest-environment happy-dom
// A notice goes out behind what it is about, so it can come after the person dealt with that. It is read then too.
import type { Address, CollabScope } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tellPerson, YOUNG_MS } from "../src/core/team/tell";
import type { Controller } from "../src/ui/controller";
import { MAX_PICKED, tellPicked, useClearTold } from "../src/ui/team/told";
import { teamMessages } from "./teamMessages";

const AMY = { id: "u_amy", name: "Amy" }, BEN = { id: "u_ben", name: "Ben" }, CHAT = "s0123456789abcdef", OTHER = "sfedcba9876543210";
const at = (me: typeof AMY) => ({ key: "k", account: "acc_1", orgId: "acc_1/org_1", workspaceId: "acc_1/ws_1", self: me }) as unknown as CollabScope;
let net: ReturnType<typeof teamMessages>, root: HTMLElement;
const inbox = () => net.inbox("user:u_amy" as Address);
beforeEach(() => { vi.useFakeTimers(); net = teamMessages(); net.state.clock = 0; root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });
const scope = at(AMY);
function Page({ c, waiting }: { c: Controller; waiting: string[] }) { useClearTold(c, scope, "chats", ["Amy"], waiting, true); return null; }
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("looks once more after something was dealt with, and then no more", async () => {
  const c = { mini: { messages: net.as("user:u_amy" as Address) } } as unknown as Controller, show = (waiting: string[]) => act(() => render(<Page c={c} waiting={waiting} />, root));
  await show([]);
  await wait(YOUNG_MS * 3);
  const asked = net.state.asked;
  await show([CHAT, OTHER]);
  await wait(1000);
  await show([OTHER]);
  await wait(1000);
  // Another change before the second look doesn't make it forget.
  await show([]);
  await wait(1000);
  expect(await tellPerson(net.as("user:u_ben" as Address), at(BEN), AMY, "suggested", CHAT)).toBe(true);
  expect(inbox()).toHaveLength(1);
  await wait(YOUNG_MS);
  expect(inbox()).toHaveLength(1);
  await wait(YOUNG_MS + 3000);
  expect(inbox()).toEqual([]);
  const now = net.state.asked;
  expect(now).toBeGreaterThan(asked);
  await wait(YOUNG_MS * 10);
  expect(net.state.asked).toBe(now);
});

function Shown({ c, since }: { c: Controller; since: Record<string, number> }) { useClearTold(c, scope, "shown", ["Amy"], [CHAT], true, since); return null; }
it("keeps a chat she was pointed to until she opens it after that", async () => {
  const c = { mini: { messages: net.as("user:u_amy" as Address) } } as unknown as Controller, show = (since: Record<string, number>) => act(() => render(<Shown c={c} since={since} />, root));
  // She had read it before he pointed her to it.
  const before = Date.now();
  await wait(1000);
  expect(await tellPerson(net.as("user:u_ben" as Address), at(BEN), AMY, "shown", CHAT)).toBe(true);
  await show({ [CHAT]: before });
  await wait(YOUNG_MS * 3);
  expect(inbox()).toHaveLength(1);
  await show({ [CHAT]: Date.now() });
  await wait(YOUNG_MS * 3);
  expect(inbox()).toEqual([]);
});

it("says who was told and who could not be, and stops at ten", async () => {
  const toast = vi.fn(), messages = net.as("user:u_ben" as Address), c = { mini: { messages, ui: { toast } } } as unknown as Controller, cy = { id: "u_cy", name: "Cy" };
  await tellPicked(c, at(BEN), [AMY], "shown", CHAT);
  expect(toast.mock.calls).toEqual([["Amy finds it in their inbox"]]);
  toast.mockClear();
  const create = messages.create;
  messages.create = ((o: Parameters<typeof create>[0]) => { if (o.title?.includes("Cy")) throw new Error("no answer"); return create(o); }) as typeof create;
  await tellPicked(c, at(BEN), [AMY, cy], "shown", CHAT);
  expect(toast.mock.calls).toEqual([["Amy finds it in their inbox"], ["Cy couldn't be told. They see it when they open Agent."]]);
  await tellPicked(c, at(BEN), Array.from({ length: MAX_PICKED + 5 }, (_, i) => ({ id: `u_${i}`, name: `P${i}` })), "shown", CHAT);
  expect(net.inbox(`user:u_${MAX_PICKED - 1}` as Address)).toHaveLength(1);
  expect(net.inbox(`user:u_${MAX_PICKED}` as Address)).toEqual([]);
});
