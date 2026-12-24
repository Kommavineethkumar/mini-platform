// Whether members share their own apps without an admin (docs/design/builder-share.md, D154): one switch for an organisation.
// It is the key `memberShare` of the organisation's publishing policy, the one the Portal app edits under Policies › Publishing.
// This row keeps no copy: it reads the policy in force, and changes that one key (`PATCH /orgs/{org}/policies/publishing`).
import { useEffect } from "preact/hooks";
import type { AccountNode } from "@mini/types";
import { ErrorNote, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { useAction, useLoad } from "../common/hooks";
import { Setting } from "./SettingsUi";

type Org = AccountNode["orgs"][number];

const bare = (id: string) => id.slice(id.lastIndexOf("/") + 1);
const EDITS = new Set(["owner", "admin"]);

/** How it is set for this organisation; undefined where its Portal is too old to have the switch. Not set means on. */
export async function readMemberShare(account: string, org: string): Promise<boolean | undefined> {
  const health = await api.portal<{ features?: unknown }>(account, "GET", "health");
  if (!Array.isArray(health?.features) || !health.features.includes("policy.keys")) return undefined;
  const r = await api.portal<{ policies?: { publishing?: { json?: { memberShare?: unknown } } } }>(account, "GET", `orgs/${encodeURIComponent(bare(org))}/policy`);
  return r?.policies?.publishing?.json?.memberShare !== false;
}

export const setMemberShare = (account: string, org: string, on: boolean) =>
  api.portal(account, "PATCH", `orgs/${encodeURIComponent(bare(org))}/policies/publishing`, { memberShare: on });

/** Hidden from guests, who cannot share, and while it cannot be read. Owners and admins change it; everyone else sees how it is set. */
export function MemberSharing({ account, org, id, named, toast }: { account: string; org: Org; id: string; /** Say which organisation: the account is in several. */ named: boolean; toast: (text: string) => void }) {
  const guest = org.role === "guest";
  const now = useLoad(async () => (guest ? undefined : readMemberShare(account, org.id)), [account, org.id, guest]);
  const act = useAction();
  useEffect(() => {
    // The host says so when this account's organisation publishes a policy, here or from anywhere else.
    const tap = (ev: { type: string; [k: string]: unknown }) => { if (ev.type === "portal.invalidate" && ev.account === account && Array.isArray(ev.scopes) && ev.scopes.includes("policy")) void now.reload(); };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, [account, now.reload]);
  if (now.data === undefined) return null;
  const on = now.data, title = "Members share their own apps";
  const change = async (next: boolean) => {
    if ((await act.run(() => setMemberShare(account, org.id, next))) !== undefined) toast(next ? "Members now share their own apps right away" : "An admin now approves each app a member shares");
    await now.reload();
  };
  return (
    <>
      <Setting id={id} title={named ? `${title} in ${org.name}` : title}
        sub="When on, a member can share their own app in their workspace right away. When off, an admin approves it first. Apps already shared stay shared."
        lock={EDITS.has(org.role) ? undefined : { who: org.name }}
        control={<Toggle label={title} on={on} disabled={act.busy} onChange={(v) => void change(v)} />} />
      <ErrorNote error={act.error} />
    </>
  );
}
