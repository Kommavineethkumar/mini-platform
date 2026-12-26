// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ConfirmHost } from "./kitx";
import { setAccount } from "./portal";
import { MembershipEditor } from "./sections/Memberships";

const { remove, replace } = vi.hoisted(() => ({ remove: vi.fn(), replace: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({ people: [] }) }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  scopeMembers: async () => [{ userId: "alice", name: "Alice", role: "member" }],
  removeScopeMember: remove,
  putScopeMembers: replace,
}));
const find = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")]
  .find(button => button.textContent?.trim() === label || button.getAttribute("aria-label") === label);
const need = (label: string) => {
  const button = find(label);
  if (!button) throw new Error(`Missing ${label}`);
  return button;
};

it.each(["scope", "account", "none"] as const)("binds member-removal confirmation to its original %s", async change => {
  const root = document.body.appendChild(document.createElement("div"));
  const view = (id: string) => [h(ConfirmHost, {}), h(MembershipEditor, { kind: "workspace", id, editable: true })];
  setAccount("original-account");
  remove.mockResolvedValue([]);
  try {
    await act(() => render(view("original-workspace"), root));
    await vi.waitFor(() => expect(find("Remove Alice")).toBeDefined());
    await act(() => need("Remove Alice").click());
    await vi.waitFor(() => expect(find("Remove")).toBeDefined());
    const confirm = need("Remove");
    if (change === "scope") await act(() => render(view("different-workspace"), root));
    await act(async () => {
      if (change === "account") setAccount("replacement-account");
      confirm.click();
    });
    if (change === "none") expect(remove).toHaveBeenCalledExactlyOnceWith("workspace", "original-workspace", "alice", "member");
    else expect(remove).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    remove.mockReset();
  }
});

it.each([true, false])("checks the current account before using the legacy replace-all fallback (switched: %s)", async switched => {
  const root = document.body.appendChild(document.createElement("div"));
  let reply: (() => void) | undefined;
  setAccount("original-account");
  remove.mockImplementation(() => new Promise<null>(resolve => { reply = () => resolve(null); }));
  try {
    await act(() => render([h(ConfirmHost, {}), h(MembershipEditor, { kind: "workspace", id: "original-workspace", editable: true })], root));
    await vi.waitFor(() => expect(find("Remove Alice")).toBeDefined());
    await act(() => need("Remove Alice").click());
    await vi.waitFor(() => expect(find("Remove")).toBeDefined());
    await act(() => need("Remove").click());
    expect(remove).toHaveBeenCalledTimes(1);
    const finish = reply;
    if (!finish) throw new Error("Missing removal response");
    await act(async () => {
      if (switched) setAccount("replacement-account");
      finish();
    });
    if (switched) expect(replace).not.toHaveBeenCalled();
    else expect(replace).toHaveBeenCalledExactlyOnceWith("workspace", "original-workspace", []);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    remove.mockReset();
    replace.mockReset();
  }
});
