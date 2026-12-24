// @vitest-environment happy-dom
// Who can open a project, said where people are added to it and removed from it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost } from "./kitx";
import { setAccount } from "./portal";
import { MembershipEditor, stillOpens } from "./sections/Memberships";

const fx = vi.hoisted(() => ({
  people: [] as { userId: string; name: string; email: string; role: string; status: string }[],
  lists: {} as Record<string, { userId: string; name: string; role: string }[] | undefined>,
  asked: [] as string[],
}));
vi.mock("./session", () => ({ useSession: () => ({ people: fx.people, role: "member", go: () => {} }) }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  scopeMembers: async (kind: string, id: string) => {
    fx.asked.push(`${kind}/${id}`);
    const list = fx.lists[`${kind}/${id}`];
    if (!list) throw new Error("not yours to read");
    return list;
  },
}));

const person = (userId: string, name: string, role = "member") => ({ userId, name, email: `${userId}@acme.test`, role, status: "active" });
const button = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === label);
const says = () => document.body.textContent ?? "";
let root: HTMLElement;
const show = async (editable = true, workspace: { id: string; name: string } | undefined = { id: "studio", name: "Studio" }) => {
  setAccount("me");
  root = document.body.appendChild(document.createElement("div"));
  await act(() => render(<><ConfirmHost /><MembershipEditor kind="project" id="site" editable={editable} workspace={workspace} /></>, root));
  await vi.waitFor(() => expect(says()).toContain("Asha"));
};
afterEach(async () => { await act(() => render(null, root)); root.remove(); setAccount(""); fx.asked.length = 0; });

describe("a project's members", () => {
  it("says who can open the project already, and what adding somebody is for", async () => {
    fx.people = [person("asha", "Asha"), person("bo", "Bo")];
    fx.lists = { "project/site": [{ userId: "asha", name: "Asha", role: "manager" }], "workspace/studio": [] };
    await show();
    expect(says()).toContain("Everyone in Studio can open this project. Add a person to give them a role here, or to let in somebody from outside Studio.");
  });

  it("tells somebody who only reads the list no more than who can open it, and asks nothing else", async () => {
    fx.people = [person("asha", "Asha"), person("bo", "Bo")];
    fx.lists = { "project/site": [{ userId: "asha", name: "Asha", role: "manager" }] };
    await show(false);
    expect(says()).toContain("Everyone in Studio can open this project.");
    expect(says()).not.toContain("Add a person");
    expect(fx.asked).toEqual(["project/site"]);
  });

  it.each([
    ["still in the workspace", [{ userId: "asha", name: "Asha", role: "member" }], "Asha is also in Studio, so they can still open this project."],
    ["from outside it", [], "They lose access to this project straight away."],
    ["when the workspace's people cannot be read", undefined, "They lose their role in this project straight away. Somebody who is also in Studio can still open it."],
  ])("says what a removal takes away: %s", async (_, around, words) => {
    fx.people = [person("asha", "Asha")];
    fx.lists = { "project/site": [{ userId: "asha", name: "Asha", role: "member" }], "workspace/studio": around };
    await show();
    await act(() => button("Remove Asha")?.click());
    await vi.waitFor(() => expect(says()).toContain(`${words} They stay in the organisation.`));
  });
});

describe("what somebody keeps", () => {
  const asha = (role: string) => ({ userId: "asha", name: "Asha", role }), inIt = (role: string) => [{ userId: "asha", role }];
  it("a viewer here who is a member of the workspace can change the project again", () => {
    expect(stillOpens(asha("viewer"), "Studio", inIt("member"), "member")).toBe("Asha is also in Studio, so they can still open this project, and change it again.");
  });
  it.each([["viewer", "member"], ["admin", "member"], ["member", "guest"], ["member", "admin"]])("nothing comes back to a workspace %s who is an organisation %s", (there, org) => {
    expect(stillOpens(asha("viewer"), "Studio", inIt(there), org)).toBe("Asha is also in Studio, so they can still open this project.");
  });
  it("an admin of the organisation opens it from outside the workspace too", () => {
    expect(stillOpens(asha("member"), "Studio", [], "owner")).toBe("Asha is an admin of the organisation, so they can still open this project.");
  });
});
