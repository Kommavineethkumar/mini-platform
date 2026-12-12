// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { CollabRoom } from "@mini/sdk";
import { BoardCollaboration } from "../src/Collaboration";

const portal = vi.hoisted(() => ({ listener: (_event: object) => {} }));
vi.mock("@mini/sdk", async load => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: { on: (_type: string, listener: typeof portal.listener) => {
    portal.listener = listener;
    return () => { portal.listener = () => {}; };
  } },
}));

it("follows new selections without reopening closed tasks or replacing an editor, and scopes activity", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onOpen = vi.fn();
  const listeners = new Set<(event: object) => void>();
  const guest = { session: "session", id: "guest", name: "Sam", hue: 0, role: "member", selection: ["first"] };
  let peers = [guest];
  const room = {
    scope: { key: "project", kind: "project", account: "acct", orgId: "acct/org", workspaceId: "acct/ws", projectId: "acct/project",
      label: { workspace: "Studio", project: "Launch" }, capabilities: { canRead: true, canWrite: true } },
    status: "live", entries: () => [], arrangement: () => ({}), presence: () => peers,
    subscribe(type: string, fn: (event: object) => void) {
      if (type === "presence") listeners.add(fn);
      return () => listeners.delete(fn);
    },
  } as unknown as CollabRoom<unknown, unknown>;
  const show = (openId: string | null) => act(() => render(<BoardCollaboration room={room} onOpen={onOpen} openId={openId} />, root));
  const presence = (task?: string) => act(() => {
    peers = task ? [{ ...guest, selection: [task] }] : [];
    for (const listen of [...listeners]) listen({ joined: [], left: task ? [] : [guest], peers });
  });
  try {
    await show(null);
    const follow = root.querySelector("select");
    if (!follow) throw new Error("Missing teammate picker");
    await act(() => { follow.value = guest.session; follow.dispatchEvent(new Event("change")); });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("first");
    expect(follow.textContent).toContain("Stop following");
    await show("first");
    await presence("second");
    await show(null);
    await presence("second");
    expect(onOpen).toHaveBeenCalledTimes(1);
    await presence("third");
    expect(onOpen).toHaveBeenLastCalledWith("third");
    await presence();
    expect(root.querySelector("select")).toBeNull();
    expect(root.textContent).toContain("Sam left the board");
    const event = { account: "acct", orgId: "org", workspaceId: "ws", projectId: "project", action: "task.updated" };
    await act(() => {
      portal.listener({ ...event, detail: { title: "Current task" } });
      portal.listener({ ...event, projectId: "other", detail: { title: "Other project" } });
      portal.listener({ ...event, account: "elsewhere", detail: { title: "Other account" } });
    });
    expect(root.textContent).toContain("Current task");
    expect(root.textContent).not.toContain("Other");
    await act(() => render(<BoardCollaboration room={{ ...room, scope: { ...room.scope, key: "other" } }} openId={null} onOpen={onOpen} />, root));
    expect(root.textContent).not.toContain("Current task");
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
