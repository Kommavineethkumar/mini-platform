// What the person looking at the Inbox may write. A guest of the organisation reads the conversations they are in, and the Portal
// takes no message from them; a viewer of a workspace or project reads the conversations kept there and still writes to a person.
// While nobody has said who they are, everything is offered, and the Portal decides.
import { useEffect, useState } from "preact/hooks";
import { mayStart, mayWriteIn, type Me } from "@mini/briefs/answer";
import type { Conversation } from "@mini/types";
import { viewClient } from "./api";
import { bare, inOrganisation, type Ctx } from "./core";
import { isRecord } from "./everywhere";

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : []);

/** The person's roles in this organisation, from the Portal's answer to `GET /me`. Null when it does not name the organisation. */
export function rolesIn(raw: unknown, org: string): Me | null {
  if (!isRecord(raw)) return null;
  const o = rows(raw.orgs).find((x) => text(x.id) === bare(org));
  if (!o || !text(o.role)) return null;
  return {
    role: text(o.role), isOperator: isRecord(raw.user) && raw.user.isOperator === true,
    workspaces: rows(o.workspaces).map((w) => ({ id: text(w.id), role: text(w.role), projects: rows(w.projects).map((p) => ({ id: text(p.id), role: text(p.role), ...(text(p.sharedFrom) ? { sharedFrom: text(p.sharedFrom) } : {}) })) })),
  };
}

export interface Writes { start: boolean; into: (scope: Conversation["scope"]) => boolean }
const ANYWHERE: Writes = { start: true, into: () => true };

/** Read once for each place the Inbox opens in. In a workspace of their own nothing is asked. */
export function useWrites(ctx: Ctx, personal: boolean, org: string): Writes {
  const team = !personal && inOrganisation(ctx), [writes, setWrites] = useState(ANYWHERE);
  useEffect(() => {
    let live = true;
    setWrites(ANYWHERE);
    if (team) viewClient(ctx.account ?? "").request<unknown>("GET", "/me").then((raw) => {
      const who = rolesIn(raw, org);
      if (live && who) setWrites({ start: mayStart(who), into: (scope) => mayWriteIn(who, scope) });
    }, () => { /* the Portal still decides */ });
    return () => { live = false; };
  }, [team, ctx.account, org]);
  return writes;
}
