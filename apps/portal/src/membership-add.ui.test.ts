// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { MembershipEditor } from "./sections/Memberships";

const { add } = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock("./session", () => ({
  useSession: () => ({ people: [{ userId: "alice", status: "active", name: "Alice" }, { userId: "bob", status: "active", name: "Bob" }] }),
}));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  scopeMembers: async () => [],
  addScopeMember: add,
}));

it("adds exactly the person and role chosen just before clicking Add", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  add.mockResolvedValue([]);
  try {
    await act(() => render(h(MembershipEditor, { kind: "workspace", id: "fixture", editable: true }), root));
    await vi.waitFor(() => expect(root.querySelectorAll("select")).toHaveLength(2));
    const [person, role] = root.querySelectorAll("select");
    const submit = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Add");
    if (!person || !role || !submit) throw new Error("Missing membership selection or Add button");
    const choose = (field: HTMLSelectElement, value: string) => { field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(() => choose(person, "alice"));
    await act(() => { choose(person, "bob"); choose(role, "admin"); submit.click(); submit.click(); });
    expect(add).toHaveBeenCalledExactlyOnceWith("workspace", "fixture", "bob", "admin");
  } finally {
    await act(() => render(null, root));
    root.remove();
    add.mockReset();
  }
});
