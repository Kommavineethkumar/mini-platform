// "Choose from People" beside a box for names in Schedule and Shared costs (docs/design/people.md, "Picked from another app"). The person
// decided that these two may use a contact they pick, and get only that person's name. So the list is Mini's (ContactPick.tsx), over the
// app: the app says that the button was pressed and hears the name that was pressed in the list. It hears nothing of the rest, not what was
// typed, and not that the list was closed.
//
// Who asks comes from the frame, never from the message. The list opens only right after a press in that frame, as the browser tells it, and
// neither the button nor the list is there while presenting or locked, with someone beside the person, or without People.
import * as MINI from "@mini/types/appIds";
import { effect, signal } from "@preact/signals";
import { CONTACT_ASKED, CONTACT_MAY, CONTACT_PICKED, handedName } from "@mini/types/contactPick";
import { toShellRect } from "../state/lasso";
import { liveFrames } from "../state/liveFrames";
import { onlyYou } from "../state/projectsStore";
import { appById } from "../state/store";
import { allFrames, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { pressedIn } from "./IntentChooser";

export const PEOPLE = MINI.people;
/** The apps that may ask. Another one is the person's decision (docs/design/people.md, rule 8), not a line here alone. */
export const MAY_PICK_CONTACT: ReadonlySet<string> = new Set([MINI.schedule, MINI.sharedcosts]);

export interface ContactPickAt { ctx: FrameCtx; id: string; x: number; y: number }
/** The open list, or null. */
export const contactPick = signal<ContactPickAt | null>(null);

const on = () => onlyYou.value && appById.value.get(PEOPLE)?.enabled === true;
const told = new WeakMap<FrameCtx, boolean>();
function tell(ctx: FrameCtx, now: boolean): void {
  if (!ctx.ready || !MAY_PICK_CONTACT.has(ctx.appId) || (told.get(ctx) ?? false) === now) return;
  told.set(ctx, now);
  post(ctx, { type: "command", name: CONTACT_MAY, args: { on: now } });
}

export const PICK_WIDTH = 288;
/** Under the button, its right edge on the button's; near the top of the view when the app gave no place. */
function placeUnder(at: { x: number; y: number } | undefined): { x: number; y: number } {
  const el = document.activeElement as HTMLElement | null, r = el?.getBoundingClientRect();
  if (!el || !r) return { x: 0, y: 0 };
  if (!at) return { x: r.left + Math.max(0, (r.width - PICK_WIDTH) / 2), y: r.top + 56 };
  const p = toShellRect(r, { w: el.offsetWidth, h: el.offsetHeight }, { ...at, w: 0, h: 0 });
  return { x: Math.max(r.left, p.x - PICK_WIDTH), y: p.y + 6 };
}

/** The person pressed someone in the list: their name, and only that, goes to the app that asked. */
export function handOver(at: ContactPickAt, name: string): void {
  contactPick.value = null;
  const said = handedName(name);
  if (said && on() && allFrames().includes(at.ctx)) post(at.ctx, { type: "command", name: CONTACT_PICKED, args: { id: at.id, name: said } });
}

let wired = false;
/** Idempotent. */
export function wireContactPickFrames(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const now = on();
    void liveFrames.value;
    for (const ctx of allFrames()) tell(ctx, now);
    if (!now) contactPick.value = null;
  });
  onFrameReady((ctx) => { told.delete(ctx); tell(ctx, on()); });
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== CONTACT_ASKED || !MAY_PICK_CONTACT.has(ctx.appId) || !on() || !pressedIn(ctx.itemId)) return;
    contactPick.value = { ctx, id: msg.id, ...placeUnder(msg.at) };
  });
}
