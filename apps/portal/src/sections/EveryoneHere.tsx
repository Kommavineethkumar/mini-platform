// "Add everyone on Launch" under a channel's people: the project's or workspace's own list, put in the field where anybody can still
// be taken out. It is read when asked for, and nothing is sent from here.
import { useEffect, useRef, useState } from "preact/hooks";
import { LinkButton } from "@mini/kit";
import type { Address } from "@mini/types";
import { isForbidden } from "../host";
import * as api from "../portal";
import type { Session } from "../session";
import { bare, plural } from "../util";

export interface Group { kind: "workspace" | "project"; id: string; name: string }

/** A conversation's scope as a list to add from, or null for the organisation, which has none, and for a place this person cannot see. */
export function groupOf(s: Pick<Session, "org">, scope: { kind: string; id: string } | undefined): Group | null {
  if (scope?.kind !== "workspace" && scope?.kind !== "project") return null;
  const all = (s.org.workspaces ?? []).flatMap((w): readonly { id: string; name: string }[] => (scope.kind === "workspace" ? [w] : w.projects ?? []));
  const found = all.find((x) => bare(x.id) === bare(scope.id));
  return found ? { kind: scope.kind, id: bare(found.id), name: found.name } : null;
}

export function EveryoneHere({ group, has, disabled, onAdd, onBusy }: {
  group: Group; /** Who is in it, or in the field, already. */ has: readonly string[]; disabled?: boolean;
  onAdd: (people: { address: Address; label: string }[]) => void; onBusy: (busy: boolean) => void;
}) {
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const live = useRef(true), here = useRef(has);
  here.current = has;
  const wait = (on: boolean) => { setBusy(on); onBusy(on); };
  // Another place was picked, or the dialog closed, while the list was on its way: it is not added then.
  useEffect(() => { live.current = true; return () => { live.current = false; onBusy(false); }; }, []);
  const add = async () => {
    wait(true); setSaid("");
    try {
      const list = await api.scopeMembers(group.kind, group.id);
      if (!live.current) return;
      const all = list.filter((m) => m.userId).map((m) => ({ address: `user:${bare(m.userId)}` as Address, label: m.name || m.email }));
      const fresh = all.filter((p) => !here.current.includes(p.address));
      if (fresh.length) onAdd(fresh);
      setSaid(fresh.length ? `Added ${plural(fresh.length, "person", "people")}. Take out anybody who should not be in it.`
        : all.length > 1 ? `Everyone on ${group.name} is here already.` : `Nobody else is on ${group.name}.`);
    } catch (e) {
      if (live.current) setSaid(isForbidden(e) ? `You cannot see who is on ${group.name}.` : `Who is on ${group.name} could not be read. Try again.`);
    } finally { if (live.current) wait(false); }
  };
  return (
    <div class="msg-everyone">
      <LinkButton disabled={disabled || busy} onClick={() => void add()}>{busy ? "Adding…" : `Add everyone on ${group.name}`}</LinkButton>
      <span class="hint" role="status">{said}</span>
    </div>
  );
}
