// @vitest-environment happy-dom
// A mounted passive read-request projection, with no actual room, notes or notices.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, type CollabScope } from "@mini/types";
import type { NotesRoom } from "../src/collab";
import type { Value } from "../src/reads/model";

const fake = vi.hoisted(() => ({ room: vi.fn(), notice: vi.fn(), get: vi.fn(async () => []), set: vi.fn(), announce: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: { settings: { labsNoteReads: true }, on: () => () => {}, collab: { room: fake.room }, kv: { get: fake.get, set: fake.set }, ui: {} },
}));
vi.mock("../src/notices/useNotices", () => ({ useNotices: ({ room }: { room: unknown }) => { fake.notice(room); return null; } }));
import { askKey } from "../src/reads/model";
import { useReads } from "../src/reads/useReads";

const ID = "n_same", TEXT = "Fictional plan";
const scope = (workspaceId: string, actor: string, name: string): CollabScope => {
  const ids = { account: "acc_fixture", orgId: "org_fixture", workspaceId };
  return { ...ids, kind: "workspace", key: collabScopeKey("workspace", ids), label: { workspace: workspaceId, org: "Fixture" },
    role: "member", capabilities: capabilitiesFor("member", "workspace"), self: { id: actor, name } };
};
const notes = (s: CollabScope) => ({ scope: s, get: () => ({ value: { text: TEXT } }) }) as unknown as NotesRoom;
function opened(s: CollabScope, name: string) {
  const by = { id: `usr_${name.toLowerCase()}`, name };
  const value: Value = { t: "ask", v: 1, note: ID, by, to: [{ id: s.self?.id ?? "", name: s.self?.name ?? "", at: 1 }], at: 1 };
  return {
    scope: s, status: "live", readOnly: false,
    entries: vi.fn(() => [{ id: askKey(ID, by.id), value, by: by.id, at: 1 }]), unsent: () => [],
    subscribe: () => () => {}, close: vi.fn(), update: vi.fn(), remove: vi.fn(),
  };
}

it("projects only the current Notes room and actor while a replacement read room is held", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const a = scope("workspace_a", "usr_asha", "Asha"), b = scope("workspace_b", "usr_ben", "Ben");
  const c = scope("workspace_b", "usr_cara", "Cara"); // same workspace key, different current actor
  const aRead = opened(a, "Old"), bRead = opened(b, "Next"), cRead = opened(c, "Fresh");
  let release = () => {};
  const held = new Promise<typeof bRead>((done) => { release = () => done(bRead); });
  fake.room.mockResolvedValueOnce(aRead).mockImplementationOnce(() => held).mockResolvedValueOnce(cRead);
  const rendered: { team: string; me: string; words: string; canWrite: boolean }[] = [];
  function Probe({ here }: { here: NotesRoom }) {
    const r = useReads({ notes: here, noteId: ID, text: TEXT, announce: fake.announce, jump: null, onJumped: () => {} });
    const now = { team: here.scope.label.workspace, me: r?.me ?? "", words: r?.line?.words ?? "", canWrite: !!r?.canWrite };
    rendered.push(now);
    return <p>{now.words}</p>;
  }
  const paint = (here: NotesRoom) => act(async () => { render(<Probe here={here} />, host); });
  try {
    await paint(notes(a));
    await vi.waitFor(() => expect(host.textContent).toBe("Old asked you to read this"));
    const before = rendered.length, beforeNotice = fake.notice.mock.calls.length;
    await paint(notes(b));
    expect(rendered.slice(before).length).toBeGreaterThan(0);
    expect(rendered.slice(before).every((r) => r.me === "" && r.words === "" && !r.canWrite)).toBe(true);
    expect(fake.notice.mock.calls.slice(beforeNotice).every(([r]) => r === null)).toBe(true);
    release();
    await vi.waitFor(() => expect(host.textContent).toBe("Next asked you to read this"));
    const again = rendered.length;
    await paint(notes(c));
    await vi.waitFor(() => expect(host.textContent).toBe("Fresh asked you to read this"));
    expect(fake.room).toHaveBeenCalledTimes(3);
    expect(rendered.slice(again).every((r) => r.me !== "usr_ben" && !r.words.includes("Next"))).toBe(true);
    expect(aRead.close).toHaveBeenCalledOnce(); expect(bRead.close).toHaveBeenCalledOnce();
    for (const r of [aRead, bRead, cRead]) { expect(r.update).not.toHaveBeenCalled(); expect(r.remove).not.toHaveBeenCalled(); }
    expect(fake.set).not.toHaveBeenCalled();
  } finally {
    release();
    await act(async () => { render(null, host); });
    host.remove();
  }
});
