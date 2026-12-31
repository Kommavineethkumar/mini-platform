// What moves when someone is offboarded (PTL-27), counted from what the client already reads: the people directory
// (their teams and who reports to them), the org's devices and the org's listings. It says only what the portal does when
// the offboarding finishes (crates/mini-portal/src/service/orgs.rs `finalize_removal`): workspace and project seats end,
// apps they publish move to the person chosen, their pending submissions are withdrawn, their devices are signed out and
// their reports move to their own manager. Pure (unit-tested).
import { plural } from "./util";
import type { Device, Listing, Member, OrgTask, Person } from "./types";

export interface OffboardCard { key: "workspaces" | "tasks" | "apps" | "devices" | "reports"; title: string; line: string }

export interface OffboardSources {
  /** The people directory; `undefined` when it could not be read. */
  people?: Person[];
  /** The org's devices; `undefined` when they could not be read. */
  devices?: Device[];
  /** The org's listings; `undefined` when they could not be read. */
  listings?: Listing[];
  /** The tasks that are theirs; `undefined` when they could not be read. */
  tasks?: OrgTask[];
}

export function offboardPreview(member: Pick<Member, "userId" | "name" | "managerUserId">, src: OffboardSources,
  opts: { toName: string; nameOf: (id: string) => string }): OffboardCard[] {
  const cards: OffboardCard[] = [];
  const unknown = "Could not be read. Nothing changes until the offboarding finishes.";
  const person = src.people?.find((p) => p.userId === member.userId);
  const teams = person?.teams?.length ?? 0;
  cards.push({
    key: "workspaces",
    title: src.people === undefined ? "Workspaces" : plural(teams, "workspace"),
    line: src.people === undefined ? unknown : teams ? "Their access ends as soon as you confirm." : "They are in no workspace.",
  });
  // The portal leaves tasks as they are, so whoever plans this hears of them while there is time.
  const open = (src.tasks ?? []).filter((t) => !t.done).length;
  cards.push({
    key: "tasks",
    title: src.tasks === undefined ? "Tasks" : plural(open, "open task"),
    line: src.tasks === undefined ? unknown : open ? `${open === 1 ? "It stays" : "They stay"} on the board in their name. Give ${open === 1 ? "it" : "them"} to somebody else there.` : "Nothing waits on them.",
  });
  const mine = (src.listings ?? []).filter((l) => l.requestedBy === member.userId);
  const apps = new Set(mine.map((l) => l.packageId)).size;
  const pending = mine.filter((l) => l.status === "pending").length;
  cards.push({
    key: "apps",
    title: src.listings === undefined ? "Apps" : plural(apps, "app"),
    line: src.listings === undefined ? unknown : apps === 0 ? "They have published nothing here."
      : `The apps they publish move to ${opts.toName || "the person you choose"}.${pending ? ` ${plural(pending, "waiting submission")} ${pending === 1 ? "is" : "are"} withdrawn.` : ""}`,
  });
  const devices = (src.devices ?? []).filter((d) => d.userId === member.userId && d.status !== "revoked").length;
  cards.push({
    key: "devices",
    title: src.devices === undefined ? "Devices" : plural(devices, "device"),
    line: src.devices === undefined ? unknown : devices ? "Signed out of the organisation." : "No device is signed in.",
  });
  const reports = (src.people ?? []).filter((p) => p.userId !== member.userId && p.managerUserId === member.userId).length;
  const manager = person?.managerUserId ?? member.managerUserId ?? null;
  cards.push({
    key: "reports",
    title: src.people === undefined ? "Reports" : plural(reports, "report"),
    line: src.people === undefined ? unknown : reports === 0 ? "Nobody reports to them."
      : manager ? `Move to their manager, ${opts.nameOf(manager)}.` : "They will report to nobody until you set a manager.",
  });
  return cards;
}

/** The note the Offboarding page keeps after a confirmed offboarding. */
export function offboardDoneNote(name: string, now: boolean, at: string): string {
  return now ? `Done. ${name}'s access ended. Everything moved as previewed.`
    : `Scheduled. ${name} has no access from now. On ${at} they are removed and everything moves as previewed.`;
}
