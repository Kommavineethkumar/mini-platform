// What Terminal tells Mini's sidebar of its sessions (Labs: `labs.projectdesk`; docs/design/projects.md, "In Terminal"): the project each
// running one is of, so the sidebar lists it there and does not offer it to another. It is the project the tab carries. One that is in a
// project only because the person put it there in the sidebar is not said: the sidebar knows that itself.
import { MAX_DESK_SESSIONS, sayDeskSessions } from "@mini/kit/src/projectDesk";
import { panes, type Tab } from "../layout";
import type { Desk } from "./model";

export function sessionsOf(desk: Desk, tabs: readonly Tab[], running: ReadonlySet<string>): Record<string, string> {
  const out: [string, string][] = [];
  for (const t of tabs) {
    const p = desk.known(t.project);
    if (p) for (const id of panes(t.layout)) if (running.has(id)) out.push([id, p.id]);
  }
  return Object.fromEntries(out.slice(-MAX_DESK_SESSIONS));
}

export class SessionsSaid {
  private last = "{}";
  /** `running` null: the list is not there yet, and nothing is said. */
  say(desk: Desk, tabs: readonly Tab[], running: ReadonlySet<string> | null): void {
    if (!desk.word || !running) return;
    const all = sessionsOf(desk, tabs, running), json = JSON.stringify(all);
    if (json === this.last) return;
    this.last = json;
    sayDeskSessions(all);
  }
  /** The switch went off, or Mini is in another workspace: the shell has forgotten what was said. */
  forgotten(): void { this.last = "{}"; }
}
