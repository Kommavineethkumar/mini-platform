// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Messages } from "./sections/Messages";

const state = vi.hoisted(() => ({ to: "First teammate", create: vi.fn(), send: vi.fn(), members: [] }));
vi.mock("./session", () => ({
  useSession: () => ({ account: "fixture", org: { id: "org", name: "Fixture org", workspaces: [] },
    people: state.members, nav: { params: { to: state.to } }, me: { user: { id: "viewer", name: "Viewer" } }, go: vi.fn() }),
}));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(),
  people: async () => [], orgFederation: async () => undefined,
}));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(),
  mini: { on: () => () => {}, messages: { conversations: async () => [], create: state.create,
    mail: { inbox: async () => [], send: state.send } } },
}));

function need<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error(`Missing ${label}`);
  return value;
}

it("replaces the old compose recipient when a new follow-up link opens Messages", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => act(() => render(h(Messages, {}), root));
  const to = () => root.querySelector<HTMLInputElement>("#msg-new-dm");
  try {
    await show();
    expect(to()?.value).toBe("First teammate");
    state.to = "Another teammate";
    await show();
    expect(to()?.value).toBe("Another teammate");
    expect(state.create).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    state.to = "First teammate";
  }
});

it("keeps an unsent Mail draft on its original audience until explicitly discarded", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => act(() => render(h(Messages, {}), root));
  const button = (label: string) => need([...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent?.trim() === label), label);
  const write = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => {
    field.value = text; field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await show();
    await act(() => button("Mail").click());
    await act(() => {
      write(need(root.querySelector<HTMLInputElement>("#msg-new-to"), "Mail recipient"), "Original mail audience");
      write(need(root.querySelector("textarea"), "Mail body"), "Unsent private draft");
    });
    state.to = "Second teammate";
    await show();
    expect(root.querySelector("textarea")?.value).toBe("Unsent private draft");
    expect(root.querySelector<HTMLInputElement>("#msg-new-to")?.value).toBe("Original mail audience");
    expect(button("Send mail").disabled).toBe(true);
    await act(() => button("Keep editing draft").click());
    expect(button("Send mail").disabled).toBe(false);
    expect(root.querySelector("textarea")?.value).toBe("Unsent private draft");

    state.to = "Third teammate";
    await show();
    await act(() => button("Discard draft and open direct message").click());
    expect(root.querySelector<HTMLInputElement>("#msg-new-dm")?.value).toBe("Third teammate");
    await act(() => button("Mail").click());
    expect(root.querySelector("textarea")?.value).toBe("");
    expect(root.querySelector<HTMLInputElement>("#msg-new-to")?.value).toBe("");
    expect(state.create).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    state.to = "First teammate";
  }
});

it("keeps a manually edited DM recipient until the link is accepted or dismissed", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const show = () => act(() => render(h(Messages, {}), root));
  const to = () => need(root.querySelector<HTMLInputElement>("#msg-new-dm"), "DM recipient");
  const button = (label: string) => need([...root.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(b => b.textContent?.trim() === label), label);
  try {
    await show();
    await act(() => {
      const field = to();
      field.value = "Manually chosen recipient";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    state.to = "New linked recipient";
    await show();
    expect(to().value).toBe("Manually chosen recipient");
    expect(button("Message").disabled).toBe(true);
    await act(() => button("Keep editing draft").click());
    expect(to().value).toBe("Manually chosen recipient");
    expect(button("Message").disabled).toBe(false);
    expect(state.create).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    state.to = "First teammate";
  }
});
