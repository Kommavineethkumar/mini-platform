// People with the same team's notes open, each with Notes on a device of their own, for tests of what they share beside the
// notes. The notes room is the SDK's real one; the rooms beside it are fake-comments.ts; conversations are noticeNet.ts. A
// test mocks "@mini/sdk" with `miniOf(stage)`: `mini` is whoever is doing something.
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";
import { createCollabRoom, type MiniCollab, type MiniMessages } from "@mini/sdk";
import type { Note } from "../src/core";
import { App } from "../src/App";
import { FakeRoom, Shared } from "./fake-comments";
import { enter } from "./focus";
import { noticeNet } from "./noticeNet";
import { note, noteScope, sharedNotes } from "./shared-portal";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

export interface Stage {
  collab?: MiniCollab; messages?: MiniMessages | undefined; shared?: unknown; settings: Record<string, unknown>;
  toast: (words: string) => void; toastError: (words: string) => void; board: { id: string; name: string }[] | null;
  /** This device's own storage, where a test looks at it. */ kv?: Map<string, unknown>;
}
export const tick = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

export type Check = (id: string, value: unknown) => string | null;
/** A team's notes, the rooms beside them by name, and the portal's conversations. */
export class Team {
  net = sharedNotes();
  rooms: Record<string, { shared: Shared; check: Check }> = {};
  inbox = noticeNet(["usr_asha", "usr_priya", "usr_ben", "usr_kim"]);
  ends: (() => void)[] = [];
  constructor(readonly stage: Stage, rooms: Record<string, Check>, notes: Record<string, string>) {
    for (const [name, check] of Object.entries(rooms)) this.rooms[name] = { shared: new Shared(), check };
    for (const [id, text] of Object.entries(notes)) this.net.portal.set(id, note(id, text));
  }
  beside(name: string): Shared { const r = this.rooms[name]; if (!r) throw new Error(`no room ${name}`); return r.shared; }
  end(): void { for (const f of this.ends.splice(0)) f(); document.body.replaceChildren(); }
}

export class Person {
  host = document.createElement("div");
  rooms: Record<string, FakeRoom> = {};
  asked: string[] = [];
  private collab: MiniCollab;
  private messages: MiniMessages;
  private openShared: ((key: string) => void) | null = null;
  constructor(readonly team: Team, readonly name: string, readonly role: CollabRole = "member") {
    document.body.append(this.host);
    const scope = noteScope(role, name), device = team.net.device(scope);
    this.messages = team.inbox.api(`usr_${name.toLowerCase()}`, role);
    this.collab = {
      scope: () => scope, teamScope: () => scope, onScope: () => () => {}, setMode: () => {},
      room: async (what: string, opts: object) => {
        this.asked.push(what);
        const beside = team.rooms[what];
        if (beside) { const r = new FakeRoom(beside.shared, scope, beside.check); r.readOnly = role === "viewer"; this.rooms[what] = r; return r; }
        const r = await createCollabRoom<Note>(device.host, what, { ...opts, presenceMs: 0 });
        team.ends.push(() => r.close());
        return r;
      },
    } as unknown as MiniCollab;
    team.ends.push(() => render(null, this.host));
  }
  room(name: string): FakeRoom { const r = this.rooms[name]; if (!r) throw new Error(`${this.name} has no room ${name}`); return r; }
  /** What the portal told this person: `mentioned you in <title>`, one for each. */
  get told(): string[] { return this.team.inbox.inbox.filter((x) => x.to === `usr_${this.name.toLowerCase()}`).map((x) => x.title); }
  async do(what: () => void | Promise<void>) {
    const { stage } = this.team;
    stage.collab = this.collab; stage.messages = this.messages;
    stage.shared = { show: () => {}, onOpen: (cb: (key: string) => void) => { this.openShared = cb; return () => {}; } };
    await act(async () => { await what(); });
    await tick();
  }
  async start() { await this.do(() => render(<App />, this.host)); }
  async open(title = "Launch plan") { await this.start(); await this.row(title); }
  rowOf(title: string) { const r = [...this.host.querySelectorAll<HTMLElement>(".item")].find((x) => x.querySelector(".title")?.textContent === title); if (!r) throw new Error(`no row ${title}`); return r; }
  /** Open a note, and wait until what is kept beside the notes is there too. */
  async row(title: string) { await this.do(() => this.rowOf(title).click()); await tick(80); }
  /** Mini opens the item of a link in Notes. */
  async follow(key: string) { await this.do(() => { if (!this.openShared) throw new Error("Notes is not listening"); this.openShared(key); }); await tick(80); }
  get text() { const ta = this.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'); if (!ta) throw new Error("no text box"); return ta; }
  /** The line that says who was not told. */
  get missed() { return this.host.querySelector(".missed-notice .mini-banner-body")?.textContent ?? null; }
  key(el: Element, key: string, more: KeyboardEventInit = {}) { return this.do(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); }); }
  find(words: string, within: ParentNode = this.host) { return [...within.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === words); }
  press(words: string, within?: ParentNode) { return this.do(() => { const b = this.find(words, within); if (!b) throw new Error(`no button ${words}`); b.click(); }); }
  select(words: string) { return this.do(() => { const ta = this.text, at = ta.value.indexOf(words); ta.focus(); enter(ta); ta.setSelectionRange(at, at + words.length); }); }
  /** Type `words` into a box, one name after "@" picked from its list. */
  async write(label: string, before: string, pick?: string, after = "") {
    const el = this.host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
    if (!el) throw new Error(`no box ${label}`);
    const type = (words: string) => this.do(() => { el.focus(); el.value = words; el.setSelectionRange(words.length, words.length); el.dispatchEvent(new Event("input", { bubbles: true })); });
    if (!pick) { await type(before); return; }
    await type(`${before}@${pick.slice(0, 2)}`);
    await this.key(el, "Enter");
    await type(`${el.value}${after}`);
  }
}
