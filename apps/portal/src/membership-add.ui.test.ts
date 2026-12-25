// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { MembershipEditor } from "./sections/Memberships";

const { add, roster } = vi.hoisted(() => ({ add: vi.fn(), roster: vi.fn(async (): Promise<unknown[]> => []) }));
vi.mock("./session", () => ({
  useSession: () => ({ people: [{ userId: "alice", status: "active", name: "Alice" }, { userId: "bob", status: "active", name: "Bob" }] }),
}));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  scopeMembers: roster,
  addScopeMember: add,
}));

it("adds exactly the person and role chosen just before clicking Add", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  add.mockResolvedValue([]);
  try {
    await act(() => render(h(MembershipEditor, { kind: "workspace", id: "fixture", editable: true }), root));
    await vi.waitFor(() => expect(root.querySelectorAll("select")).toHaveLength(2));
    expect(root.textContent).toContain("No members yet. Choose the first person below.");
    const [person, role] = root.querySelectorAll("select");
    const submit = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Add");
    if (!person || !role || !submit) throw new Error("Missing membership selection or Add button");
    const choose = (field: HTMLSelectElement, value: string) => { field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(() => choose(person, "alice"));
    await act(() => { choose(person, "bob"); choose(role, "admin"); submit.click(); submit.click(); });
    expect(add).toHaveBeenCalledExactlyOnceWith("workspace", "fixture", "bob", "admin", null);
  } finally {
    await act(() => render(null, root));
    root.remove();
    add.mockReset();
  }
});

it("updates a teammate’s role once before the membership editor repaints", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let role = "member";
  roster.mockImplementation(async () => [{ userId: "alice", name: "Alice", email: "alice@fixture.invalid", role }]);
  add.mockImplementation(async (_kind, _id, _person, updated) => { role = updated; return []; });
  try {
    await act(() => render(h(MembershipEditor, { kind: "workspace", id: "fixture", editable: true }), root));
    const field = () => root.querySelector<HTMLSelectElement>(`select[aria-label="Alice's role"]`);
    await vi.waitFor(() => expect(field()?.value).toBe("member"));
    const change = (next: string) => {
      const select = field();
      if (!select) throw new Error("Missing teammate role field");
      select.value = next;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(() => { change("admin"); change("admin"); });
    expect(add).toHaveBeenCalledExactlyOnceWith("workspace", "fixture", "alice", "admin", "member");
    await vi.waitFor(() => expect(field()?.disabled).toBe(false));
    await act(() => change("member"));
    expect(add.mock.calls).toEqual([["workspace", "fixture", "alice", "admin", "member"], ["workspace", "fixture", "alice", "member", "admin"]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    add.mockReset();
    roster.mockReset().mockResolvedValue([]);
  }
});

it("keeps the role list and Remove within reach in a narrow pane, and a role still saves there", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 360, height: 0, top: 0, left: 0, right: 360, bottom: 0, x: 0, y: 0 } as DOMRect);
  roster.mockResolvedValue([{ userId: "alice", name: "Alice", email: "alice@fixture.invalid", role: "member" }]);
  add.mockResolvedValue([]);
  try {
    await act(() => render(h(MembershipEditor, { kind: "workspace", id: "fixture", editable: true }), root));
    await vi.waitFor(() => expect([...root.querySelectorAll("th")].map((t) => t.textContent)).toEqual(["Person"]));
    const role = root.querySelector<HTMLSelectElement>(`td:first-child select[aria-label="Alice's role"]`);
    if (!role) throw new Error("Missing role list under the name");
    await act(() => { role.value = "admin"; role.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(add).toHaveBeenCalledExactlyOnceWith("workspace", "fixture", "alice", "admin", "member");
    expect(root.querySelector('button[aria-label="Remove Alice"]')).not.toBeNull();
  } finally {
    box.mockRestore();
    await act(() => render(null, root));
    root.remove();
    add.mockReset();
    roster.mockReset().mockResolvedValue([]);
  }
});
