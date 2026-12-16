// @vitest-environment happy-dom
// Collaboration indicators (collaborative-sdk-and-accessibility § 8, cases 42-44): the pill's five states and popover,
// the presence stack, a peer's selection outline and pointer, and the room hook.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  CollabFieldLock, CollabStatusPill, PEER_SHAPES, PeerCursor, PeerSelection, PresenceStack, collabPillSentence, collabPillState, collabPillText,
  peerHue, peerInitials, peerShape, useCollabRoom,
  type CollabEntryLike, type CollabPeerLike, type CollabRoomEventLike, type CollabRoomLike, type CollabRoomState, type CollabScopeLike, type CollabStatusLike,
} from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  document.documentElement.removeAttribute("data-motion");
  vi.useRealTimers();
});

const mount = (vnode: any) => act(() => { render(vnode, root); });
const key = (k: string, o: KeyboardEventInit = {}) => act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const pill = () => root.querySelector<HTMLButtonElement>(".collab-pill")!;
const pop = () => document.querySelector<HTMLElement>(".collab-pop");

const personal: CollabScopeLike = { kind: "personal", label: { workspace: "Home" }, role: "owner", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: true } };
const team: CollabScopeLike = { kind: "workspace", label: { workspace: "Design review" }, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: false }, self: { id: "me", name: "Me" } };
const guest: CollabScopeLike = { ...team, role: "guest", capabilities: { canRead: true, canWrite: false, canArrange: false, isPersonal: false } };
const peer = (name: string, hue: number, extra: Partial<CollabPeerLike> = {}): CollabPeerLike => ({ id: name.toLowerCase(), name, role: "member", session: `s-${name}`, hue, at: 0, ...extra });
const asha = peer("Asha", 0, { role: "manager", editing: "card-7" });
const three = [asha, peer("Ben Okri", 1), peer("Chen", 2)];

describe("CollabStatusPill", () => {
  it("shortens live workspace access without losing role, presence or the dialog", () => {
    mount(<CollabStatusPill scope={team} status="live" workspaceLabel="name" peers={three} />);
    expect(pill().textContent).toBe("Design review");
    expect(pill().getAttribute("aria-label")).toContain("you can edit as member, 3 people here");
    mount(<CollabStatusPill scope={team} status="live" workspaceLabel="icon" peers={three} />);
    expect(pill().dataset.compact).toBe("true");
    expect(pill().title).toBe("Design review · Can edit");
    act(() => pill().click());
    expect(pop()?.textContent).toContain("Your role is member");
  });

  it("keeps exceptional states and project names visible when the workspace is already named", () => {
    mount(<CollabStatusPill scope={guest} status="live" workspaceLabel="icon" />);
    expect(pill().dataset.compact).toBeUndefined();
    expect(pill().textContent).toContain("View only");
    mount(<CollabStatusPill scope={team} status="offline" workspaceLabel="icon" />);
    expect(pill().dataset.compact).toBeUndefined();
    expect(pill().textContent).toContain("Offline");
    mount(<CollabStatusPill scope={team} status="loading" workspaceLabel="icon" />);
    expect(pill().dataset.compact).toBeUndefined();
    mount(<CollabStatusPill scope={team} status="live" personalCopy workspaceLabel="icon" />);
    expect(pill().textContent).toContain("My copy");
    mount(<CollabStatusPill scope={{ ...team, kind: "project", label: { ...team.label, project: "Launch" } }} status="live" workspaceLabel="icon" />);
    expect(pill().textContent).toContain("Launch");
  });

  it("names each of the five states in a full sentence, and marks them with words, icon and border hooks", () => {
    mount(<CollabStatusPill scope={personal} />);
    expect(pill().getAttribute("aria-label")).toBe("Personal workspace Home, only you can see it");
    expect(pill().textContent).toBe("Personal");
    expect(pill().dataset.state).toBe("personal");
    expect(pill().hasAttribute("data-readonly")).toBe(false);

    mount(<CollabStatusPill scope={team} peers={three} />);
    expect(pill().getAttribute("aria-label")).toBe("Team workspace Design review, you can edit as member, 3 people here");
    expect(pill().textContent).toBe("Design review · Can edit");
    expect(pill().hasAttribute("data-readonly")).toBe(false);

    mount(<CollabStatusPill scope={guest} peers={[asha]} />);
    expect(pill().getAttribute("aria-label")).toBe("Team workspace Design review, view only as guest, 1 person here");
    expect(pill().textContent).toBe("Design review · View only");
    expect(pill().dataset.readonly).toBe("true");
    expect(pill().querySelector(".collab-pill-badge svg")).not.toBeNull(); // the lock badge

    mount(<CollabStatusPill scope={team} personalCopy />);
    expect(pill().getAttribute("aria-label")).toBe("Team workspace Design review, working in my personal copy, no one else here");
    expect(pill().textContent).toBe("Design review · My copy");
    expect(pill().dataset.copy).toBe("true");
    expect(pill().querySelector(".collab-pill-badge")).toBeNull();

    mount(<CollabStatusPill scope={team} peers={three} status="offline" />);
    expect(pill().getAttribute("aria-label")).toBe("Team workspace Design review, you can edit as member, 3 people here, offline");
    expect(pill().textContent).toBe("Design review · Can edit · Offline");
    expect(pill().dataset.offline).toBe("true");
    expect(pill().dataset.state).toBe("edit"); // offline is appended; the state under it is unchanged
  });

  it("uses a different icon shape for each state", () => {
    const shapes = new Set<string>();
    for (const [scope, copy] of [[personal, false], [team, false], [guest, false], [team, true]] as const) {
      mount(<CollabStatusPill scope={scope} personalCopy={copy} />);
      shapes.add(pill().querySelector(".collab-pill-icon")!.innerHTML);
    }
    expect(shapes.size).toBe(4);
  });

  it("is a dialog trigger and not a live region; compact mode keeps the text in the DOM", () => {
    mount(<CollabStatusPill scope={guest} compact />);
    const b = pill();
    expect(b.tagName).toBe("BUTTON");
    expect(b.getAttribute("aria-haspopup")).toBe("dialog");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.hasAttribute("aria-live")).toBe(false);
    expect(b.getAttribute("role")).toBeNull();
    expect(b.dataset.compact).toBe("true");
    expect(b.querySelector(".collab-pill-label")!.textContent).toBe("Design review · View only");
    expect(b.getAttribute("aria-label")).toContain("view only as guest");
    expect(b.getAttribute("title")).toBe("Design review · View only");
  });

  it("names a project scope by its project", () => {
    const project: CollabScopeLike = { ...team, kind: "project", label: { workspace: "Design review", project: "Launch" } };
    expect(collabPillText(project)).toBe("Launch · Can edit");
    expect(collabPillSentence(project, { people: 2 })).toBe("Team project Launch, you can edit as member, 2 people here");
    expect(collabPillState(personal, true)).toBe("personal"); // there is no personal copy of a personal scope
  });

  it("opens a dialog that says the role, what it allows and who is here", () => {
    mount(<CollabStatusPill scope={guest} peers={three} editingLabel={(id) => (id === "card-7" ? "Card 7" : undefined)} />);
    act(() => { pill().click(); });
    const d = pop()!;
    expect(pill().getAttribute("aria-expanded")).toBe("true");
    expect(pill().getAttribute("aria-controls")).toBe(d.id);
    expect(d.getAttribute("role")).toBe("dialog");
    expect(document.getElementById(d.getAttribute("aria-labelledby")!)!.textContent).toBe("Team workspace Design review");
    expect(d.textContent).toContain("Your role is guest.");
    expect(d.textContent).toContain("You can view. You can't edit shared items or change the shared arrangement.");
    expect(d.querySelector(".collab-pop-ask")!.textContent).toBe("Ask a workspace admin for edit access.");
    const people = [...d.querySelectorAll(".collab-pop-people > li")].map((li) => li.lastElementChild!.textContent);
    expect(people).toEqual(["Asha, manager, editing Card 7", "Ben Okri, member", "Chen, member"]);
    expect(d.querySelector(".collab-pop-actions")).toBeNull(); // no callbacks given, no buttons drawn
  });

  it("traps focus, closes on Escape and gives focus back to the pill", () => {
    mount(<CollabStatusPill scope={team} peers={three} onPersonalCopy={() => {}} onFork={() => {}} />);
    pill().focus();
    act(() => { pill().click(); });
    const d = pop()!;
    const buttons = [...d.querySelectorAll<HTMLButtonElement>("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Switch to my personal copy", "Fork to Personal"]);
    expect(document.activeElement).toBe(buttons[0]);
    buttons[1]!.focus();
    key("Tab");
    expect(document.activeElement).toBe(buttons[0]);
    key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(buttons[1]);
    key("Escape");
    expect(pop()).toBeNull();
    expect(pill().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(pill());
  });

  it("takes focus itself when it has no controls, and closes on a press outside", () => {
    mount(<CollabStatusPill scope={personal} />);
    pill().focus();
    act(() => { pill().click(); });
    expect(document.activeElement).toBe(pop());
    expect(pop()!.textContent).toContain("Only you can see and change this workspace.");
    act(() => { pop()!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
    expect(pop()).not.toBeNull();
    act(() => { document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
    expect(pop()).toBeNull();
    expect(document.activeElement).toBe(pill());
  });

  it("switches to the personal copy and back, and forks, closing first", () => {
    const copy = vi.fn();
    const fork = vi.fn();
    mount(<CollabStatusPill scope={team} onPersonalCopy={copy} onFork={fork} />);
    act(() => { pill().click(); });
    act(() => { pop()!.querySelectorAll("button")[0]!.click(); });
    expect(copy).toHaveBeenLastCalledWith(true);
    expect(pop()).toBeNull();

    mount(<CollabStatusPill scope={team} personalCopy onPersonalCopy={copy} onFork={fork} />);
    act(() => { pill().click(); });
    const [back, forkBtn] = [...pop()!.querySelectorAll("button")];
    expect(back!.textContent).toBe("Back to team");
    act(() => { back!.click(); });
    expect(copy).toHaveBeenLastCalledWith(false);

    act(() => { pill().click(); });
    act(() => { [...pop()!.querySelectorAll("button")].find((b) => b.textContent === forkBtn!.textContent)!.click(); });
    expect(fork).toHaveBeenCalledTimes(1);
    expect(pop()).toBeNull();
  });

  it("can be opened from outside (the presence overflow)", () => {
    const change = vi.fn();
    mount(<CollabStatusPill scope={team} open onOpenChange={change} />);
    expect(pop()).not.toBeNull();
    key("Escape");
    expect(change).toHaveBeenCalledWith(false);
    expect(pop()).not.toBeNull(); // controlled: the owner decides
  });
});

describe("PresenceStack", () => {
  it("is a list named People here; each mark is initials plus a shape, named with the role", () => {
    mount(<PresenceStack peers={three} />);
    const ul = root.querySelector("ul.presence-stack")!;
    expect(ul.getAttribute("aria-label")).toBe("People here");
    const chips = [...ul.querySelectorAll<HTMLElement>(".peer-chip")];
    expect(chips.map((c) => c.getAttribute("aria-label"))).toEqual(["Asha (manager)", "Ben Okri (member)", "Chen (member)"]);
    expect(chips.map((c) => c.getAttribute("title"))).toEqual(["Asha (manager)", "Ben Okri (member)", "Chen (member)"]);
    expect(chips.map((c) => c.textContent)).toEqual(["●A", "■BO", "▲C"]);
    expect(chips.map((c) => c.dataset.peerHue)).toEqual(["0", "1", "2"]);
    expect(ul.querySelector("button")).toBeNull();
  });

  it("folds peers past max into a +N button that opens the full list", () => {
    const open = vi.fn();
    mount(<PresenceStack peers={[...three, peer("Dee", 3), peer("Eli", 4)]} max={3} onOverflow={open} />);
    expect(root.querySelectorAll(".peer-chip")).toHaveLength(3);
    const more = root.querySelector<HTMLButtonElement>("button.presence-more")!;
    expect(more.textContent).toBe("+2");
    expect(more.getAttribute("aria-label")).toBe("2 more people, show everyone here");
    expect(more.getAttribute("aria-haspopup")).toBe("dialog");
    expect(more.parentElement!.tagName).toBe("LI");
    act(() => { more.click(); });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("pairs each of the eight hues with its own shape, whatever index it is given", () => {
    expect([...PEER_SHAPES]).toEqual(["●", "■", "▲", "◆", "★", "⬟", "⬢", "✚"]);
    expect(new Set(PEER_SHAPES).size).toBe(8);
    expect(peerShape(9)).toBe("■");
    expect(peerHue(-1)).toBe(7);
    expect(peerHue(Number.NaN)).toBe(0);
    expect(peerInitials("  asha   rao ")).toBe("AR");
    expect(peerInitials("")).toBe("?");
  });
});

describe("PeerSelection and PeerCursor", () => {
  it("describes the selected item with hidden text, and keeps what already described it", () => {
    mount(<PeerSelection peer={peer("Asha", 0)}><button id="card" aria-describedby="hint">Card 7</button></PeerSelection>);
    const card = root.querySelector("#card")!;
    const ids = card.getAttribute("aria-describedby")!.split(" ");
    expect(ids[0]).toBe("hint");
    const desc = document.getElementById(ids[1]!)!;
    expect(desc.textContent).toBe("Selected by Asha");
    expect(desc.classList.contains("sr-only")).toBe(true);
    const outline = root.querySelector<HTMLElement>(".peer-outline")!;
    expect(outline.dataset.peerHue).toBe("0");
    expect(outline.hasAttribute("aria-describedby")).toBe(false);
    const tag = outline.querySelector(".peer-tag")!;
    expect(tag.textContent).toBe("●Asha");
    expect(tag.getAttribute("aria-hidden")).toBe("true"); // the description says it once
  });

  it("says the peer is editing, from the peer or the prop", () => {
    mount(<PeerSelection peer={asha}><div id="card">Card 7</div></PeerSelection>);
    expect(document.getElementById(root.querySelector("#card")!.getAttribute("aria-describedby")!)!.textContent).toBe("Asha is editing");
    expect(root.querySelector<HTMLElement>(".peer-outline")!.dataset.editing).toBe("true");
    mount(<PeerSelection peer={asha} editing={false}><div id="card">Card 7</div></PeerSelection>);
    expect(document.getElementById(root.querySelector("#card")!.getAttribute("aria-describedby")!)!.textContent).toBe("Selected by Asha");
  });

  it("describes a group when it wraps more than one thing", () => {
    mount(<PeerSelection peer={peer("Asha", 0)}><span>One</span><span>Two</span></PeerSelection>);
    const outline = root.querySelector(".peer-outline")!;
    expect(outline.getAttribute("role")).toBe("group");
    expect(document.getElementById(outline.getAttribute("aria-describedby")!)!.textContent).toBe("Selected by Asha");
  });

  it("puts the tag below when there is no room above, and above otherwise", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    const at = (top: number) => ({ left: 10, top, right: 110, bottom: top + 30, width: 100, height: 30, x: 10, y: top, toJSON: () => ({}) }) as DOMRect;
    rect.mockReturnValue(at(4));
    mount(<PeerSelection peer={peer("Asha", 0)}><button>Card</button></PeerSelection>);
    expect(root.querySelector<HTMLElement>(".peer-tag")!.dataset.place).toBe("bottom");
    rect.mockReturnValue(at(200));
    mount(<PeerSelection peer={peer("Asha", 1)}><button>Card</button></PeerSelection>);
    expect(root.querySelector<HTMLElement>(".peer-tag")!.dataset.place).toBe("top");
    rect.mockRestore();
  });

  it("hangs the tag from the right edge when it would leave the window", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: window.innerWidth - 20, top: 200, right: window.innerWidth - 4, bottom: 230, width: 16, height: 30, x: 0, y: 200, toJSON: () => ({}) } as DOMRect);
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(60);
    mount(<PeerSelection peer={peer("Asha", 0)}><button>Card</button></PeerSelection>);
    expect(root.querySelector<HTMLElement>(".peer-tag")!.dataset.align).toBe("end");
    rect.mockRestore();
    width.mockRestore();
  });

  it("draws a pointer hidden from assistive technology, and nothing without a position", () => {
    mount(<PeerCursor peer={peer("Asha", 3, { cursor: { x: 40, y: 12 } })} />);
    const c = root.querySelector<HTMLElement>(".peer-cursor")!;
    expect(c.getAttribute("aria-hidden")).toBe("true");
    expect(c.dataset.peerHue).toBe("3");
    expect(c.style.transform).toBe("translate(40px, 12px)");
    expect(c.textContent).toBe("◆Asha");
    mount(<PeerCursor peer={peer("Asha", 3)} />);
    expect(root.querySelector(".peer-cursor")).toBeNull();
  });

  it("under reduced motion moves the pointer at most four times a second", () => {
    vi.useFakeTimers();
    document.documentElement.setAttribute("data-motion", "reduced");
    const p = peer("Asha", 0);
    const at = () => root.querySelector<HTMLElement>(".peer-cursor")!.style.transform;
    mount(<PeerCursor peer={p} x={0} y={0} />);
    act(() => { vi.advanceTimersByTime(1); });
    mount(<PeerCursor peer={p} x={10} y={0} />);
    mount(<PeerCursor peer={p} x={20} y={0} />);
    expect(at()).toBe("translate(0px, 0px)");
    act(() => { vi.advanceTimersByTime(249); });
    expect(at()).toBe("translate(20px, 0px)"); // one jump to the latest point; 10 was never drawn
  });
});

describe("useCollabRoom", () => {
  function fakeRoom(init: { entries?: CollabEntryLike<string>[]; readOnly?: boolean; status?: CollabStatusLike } = {}) {
    const subs = new Map<CollabRoomEventLike, Set<(e?: unknown) => void>>();
    const room = {
      readOnly: init.readOnly ?? false,
      status: init.status ?? ("live" as CollabStatusLike),
      list: init.entries ?? [],
      arr: {} as Record<string, number>,
      peers: [] as CollabPeerLike[],
      entries() { return this.list; },
      arrangement() { return this.arr; },
      presence() { return this.peers; },
      subscribe(type: CollabRoomEventLike, cb: (e?: unknown) => void) {
        if (!subs.has(type)) subs.set(type, new Set());
        subs.get(type)!.add(cb);
        return () => { subs.get(type)!.delete(cb); };
      },
      emit(type: CollabRoomEventLike) { act(() => { subs.get(type)?.forEach((f) => f()); }); },
      listeners: () => [...subs.values()].reduce((n, s) => n + s.size, 0),
    };
    return room;
  }
  let seen: CollabRoomState<string, number> | undefined;
  function Probe({ room }: { room?: CollabRoomLike<string, number> }) { seen = useCollabRoom<string, number>(room); return null; }
  const entry = (id: string, value: string): CollabEntryLike<string> => ({ id, value, seq: 1, by: "me", at: 0 });

  it("is loading and read-only until there is a room", () => {
    mount(<Probe />);
    expect(seen).toEqual({ entries: [], arrangement: {}, peers: [], readOnly: true, status: "loading" });
  });

  it("reads the room and follows change, arrange, presence, access and status", () => {
    const room = fakeRoom({ entries: [entry("a", "one")] });
    mount(<Probe room={room} />);
    expect(seen!.room).toBe(room);
    expect(seen!.entries.map((e) => e.value)).toEqual(["one"]);
    expect(seen!.readOnly).toBe(false);
    expect(seen!.status).toBe("live");

    room.list = [entry("a", "one"), entry("b", "two")];
    room.emit("change");
    expect(seen!.entries.map((e) => e.id)).toEqual(["a", "b"]);
    room.arr = { a: 2 };
    room.emit("arrange");
    expect(seen!.arrangement).toEqual({ a: 2 });
    room.peers = [asha];
    room.emit("presence");
    expect(seen!.peers).toEqual([asha]);
    room.readOnly = true;
    room.emit("access");
    expect(seen!.readOnly).toBe(true);
    room.status = "offline";
    room.emit("status");
    expect(seen!.status).toBe("offline");
  });


  it.each(["live", "offline"] as const)("keeps the last rendered content but removes peers and editability when a %s room closes", status => {
    const room = fakeRoom({ status, entries: [entry("a", "one")] });
    room.arr = { a: 2 };
    room.peers = [asha];
    mount(<Probe room={room} />);
    const { entries, arrangement } = seen!;
    expect(seen).toMatchObject({ status, readOnly: false, peers: [asha] });

    // SDK close clears peer/capability reads and emits status only. Cached content is not freshly read from a closed handle.
    room.status = "closed";
    room.peers = [];
    room.readOnly = true;
    room.list = [];
    room.arr = {};
    room.emit("status");
    expect(seen).toMatchObject({ status: "closed", readOnly: true, peers: [] });
    expect(seen!.entries).toBe(entries);
    expect(seen!.arrangement).toBe(arrangement);
    const closed = seen;
    room.emit("status");
    expect(seen).toBe(closed);

    const next = fakeRoom({ entries: [entry("new", "two")] });
    next.peers = [three[1]!];
    mount(<Probe room={next} />);
    expect(seen).toMatchObject({ room: next, status: "live", readOnly: false, peers: next.peers, entries: next.list });
  });

  it("unsubscribes on unmount and when the room is swapped, and never shows the old room's data", () => {
    const first = fakeRoom({ entries: [entry("a", "one")] });
    const second = fakeRoom({ entries: [entry("z", "last")], readOnly: true });
    mount(<Probe room={first} />);
    expect(first.listeners()).toBe(5);
    mount(<Probe room={second} />);
    expect(first.listeners()).toBe(0);
    expect(second.listeners()).toBe(5);
    expect(seen!.room).toBe(second);
    expect(seen!.entries.map((e) => e.id)).toEqual(["z"]);
    expect(seen!.readOnly).toBe(true);
    act(() => { render(null, root); });
    expect(second.listeners()).toBe(0);
  });
});

describe("a closed collaboration view", () => {
  it.each([true, false])("labels what happened without an edit or copy action (compact: %s)", async compact => {
    const copy = vi.fn(), fork = vi.fn();
    await mount(<CollabStatusPill scope={team} status="closed" compact peers={three} onPersonalCopy={copy} onFork={fork} />);
    const status = root.querySelector(".collab-pill");
    expect(status?.getAttribute("role")).toBe("status");
    expect(status?.textContent).toBe("Collaboration closed");
    expect(status?.tagName).toBe("SPAN");
    expect(status?.getAttribute("tabindex")).toBe("-1");
    expect(root.querySelector("button")).toBeNull();
    expect(pop()).toBeNull();
    expect(copy).not.toHaveBeenCalled();
    expect(fork).not.toHaveBeenCalled();
  });

  it("retires a controlled popover and stale action on close, restores owned focus and requires a new open", async () => {
    const copy = vi.fn(), changed = vi.fn();
    const show = (status: CollabStatusLike) => mount(<><CollabStatusPill scope={team}
      status={status} open onOpenChange={changed} onPersonalCopy={copy} /><button id="after-pill">After pill</button></>);
    await show("live");
    const dialog = pop();
    const oldAction = dialog?.querySelector<HTMLButtonElement>("button");
    const titleId = dialog?.getAttribute("aria-labelledby");
    expect(titleId).not.toBe(dialog?.id);
    expect(document.getElementById(titleId ?? "")?.textContent).toBe("Team workspace Design review");
    if (!oldAction) throw new Error("Missing fixture popover action");
    oldAction.focus();
    expect(document.activeElement).toBe(oldAction);

    await show("closed");
    expect(pop()).toBeNull();
    expect(changed).toHaveBeenCalledExactlyOnceWith(false);
    expect(document.activeElement).toBe(root.querySelector('[role="status"]'));
    await act(() => oldAction.click());
    expect(copy).not.toHaveBeenCalled();

    await show("live");
    expect(pop()).toBeNull();
    expect(pill().getAttribute("aria-expanded")).toBe("false");
    await act(() => { pill().focus(); pill().click(); });
    expect(changed.mock.calls).toEqual([[false], [true]]);
    await act(() => oldAction.click());
    expect(copy).not.toHaveBeenCalled();
    await act(() => pop()?.querySelector("button")?.click());
    expect(copy).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("does not steal focus from work beside a closed status and keeps offline as a different state", async () => {
    const show = (status: CollabStatusLike) => mount(<>
      <CollabStatusPill scope={team} status={status} />
      <button>Keep working</button>
    </>);
    await show("offline");
    const outside = [...root.querySelectorAll("button")].find(b => b.textContent === "Keep working");
    if (!outside) throw new Error("Missing other focus target");
    expect(pill().getAttribute("aria-label")).toContain("offline");
    expect(pill().textContent).toContain("Offline");
    outside.focus();
    await show("closed");
    expect(document.activeElement).toBe(outside);
    expect(root.textContent).not.toContain("Offline");
    expect(root.textContent).toContain("Collaboration closed");
  });
});

describe("empty collaboration parts (K-3)", () => {
  it("draws no presence list when nobody else is here", () => {
    mount(<PresenceStack peers={[]} />);
    expect(document.querySelector(".presence-stack")).toBeNull();
  });
  it("draws no field lock when there is no field and nobody is editing", () => {
    mount(<CollabFieldLock peers={[]} field="title" />);
    expect(document.querySelector(".collab-field-lock")).toBeNull();
  });
  it("keeps the field when nobody is editing it", () => {
    mount(<CollabFieldLock peers={[]} field="title"><input aria-label="Title" /></CollabFieldLock>);
    expect(document.querySelector(".collab-field-lock input")).not.toBeNull();
  });
});
