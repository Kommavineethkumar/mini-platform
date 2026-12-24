// The items Mini keeps in the vault for itself. Every personal workspace runs on a small server of Mini's own on this
// computer (crates/mini-host/src/portal.rs): its sign-in is a login made by Mini with the address `owner@personal.mini`,
// and each server Mini is signed in to leaves a sign-in token. Nobody saved these, nothing here is for a website, and
// taking one away signs Mini out of its own workspace, so Vault shows them apart from the person's things.
import type { Item } from "./core";

/** The address Mini signs in with on this computer (`PERSONAL_EMAIL`). Not a mailbox anyone can have. */
const MINIS_OWN = "owner@personal.mini";

export const isMinis = (item: Pick<Item, "kind" | "username">): boolean => item.kind === "portal_token" || (item.kind === "login" && item.username === MINIS_OWN);

/** The person's own items, and the ones Mini keeps for itself. */
export function splitMinis(items: readonly Item[]): { own: Item[]; minis: Item[] } {
  const own: Item[] = [], minis: Item[] = [];
  for (const item of items) (isMinis(item) ? minis : own).push(item);
  return { own, minis };
}

/** What the host calls both items of the personal workspace. */
const PERSONAL = "Mini personal portal";

/** What one of them is for, in a few words. */
export function minisWords(item: Pick<Item, "kind" | "name">): { title: string; sub: string } {
  if (item.name !== PERSONAL) return { title: item.name, sub: "Keeps you signed in to your organisation" };
  return item.kind === "portal_token"
    ? { title: "Personal workspace, signed in", sub: "Keeps your personal workspace open on this computer" }
    : { title: "Personal workspace, password", sub: "Mini made it, to open your personal workspace on this computer" };
}
