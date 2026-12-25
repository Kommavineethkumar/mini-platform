// @vitest-environment happy-dom
// A notice goes out behind what it is about, so it can come after the person dealt with that. It is read then too.
import type { Address, CollabScope } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tellPerson, YOUNG_MS } from "../src/core/team/tell";
import type { Controller } from "../src/ui/controller";
import { useClearTold } from "../src/ui/team/told";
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
