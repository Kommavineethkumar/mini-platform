import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RenderableProps } from "preact";
import { Button, KV, Pill, Section, Select, TextArea, Toggle } from "@mini/kit";
import { FitTable } from "../fitTable";
import { newerValues } from "@mini/types/newerValues";
import { NewerNote, SAVED_FIRST, keepTyped } from "../newer";
import * as api from "../portal";
import { Async, Note, run, SearchBox, useBusy, useResource } from "../kitx";
import { TableRows } from "../moves";
import { useSession } from "../session";
import type { MeOrg } from "../types";
import { bare, fmtTime } from "../util";
import { draftFromPolicy, isEntry, normOrgFederation, peerRows, policyBody, policyDirty, policySummary, validatePolicy, type FederationPolicy, type MyFederation, type OrgFederation, type PolicyDraft } from "../federation";

const ENTRY_HINT = "One per line: portal.example.com (every org there), portal.example.com/org-slug (one org), local/org-slug (an org on this portal), local (all of them) or * (anyone).";

/**
 * Which portals and orgs this org exchanges mail and direct messages with (docs/design/company-and-federation.md § 3).
 * Everyone reads it; owners and admins edit. Nothing shows on a portal that has no federation routes.
 */
export function FederationSettings({ onInUse }: { onInUse?: (inUse: boolean) => void } = {}) {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.orgFederation(org), [org], false, ["policy"]);
  const v = res.data;
  const inUse = !!v && v.portal.enabled && v.policy.enabled && v.policy.allow.length > 0;
  useEffect(() => { onInUse?.(inUse); }, [inUse]);
  return (
    <Async res={res} rows={2}>
      {(v) => (v === null ? null : !v.portal.enabled ? <Off /> : <>
        {v.canEdit ? <PolicyForm v={v} onSaved={(next) => res.set(next)} /> : <ReadOnly v={v} />}
        <Peers key={JSON.stringify([s.account, org, s.me.user?.id])} v={v} />
      </>)}
    </Async>
  );
}

function Off() {
  return (
    <Section title="Mail outside the organisation">
      <Note>This portal does not exchange mail with other organisations. The person who runs the server can turn that on (see Distribution in the docs).</Note>
    </Section>
  );
}

/** The saved allow list as peers with what the policy does to each (PTL-41). */
function Peers({ v }: { v: OrgFederation }) {
  const [query, setQuery] = useState("");
  const rows = peerRows(v.policy);
  const needle = query.trim().toLowerCase();
  const visible = needle ? rows.filter(row => [row.entry, row.peer, row.covers, row.policy].some(text => text.toLowerCase().includes(needle))) : rows;
  return (
    <Section title="Saved federation peers" sub="Saved policy, not delivery status">
      {(rows.length > 5 || query) && <SearchBox placeholder="Find saved peer" value={query} onInput={setQuery} />}
      <TableRows keys={visible.map((r) => r.entry)} view={needle}>{rows.length === 0 ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
        No peers yet. {v.canEdit ? "Add a portal or organisation to Allow and save." : "An owner or admin can add one."}
      </div>
        : !visible.length ? <p class="muted" role="status">No matches in this saved allow list.</p> : (
        <FitTable at={520} label="Federation peers" rows={visible.map((r) => ({ ...r, key: r.entry }))} columns={[
          { key: "peer", title: "Peer", render: (r) => <span class="mono" style={{ overflowWrap: "anywhere" }}>{r.peer}</span> },
          { key: "covers", title: "Covers", narrow: "bare", render: (r) => <span class="muted">{r.covers}</span> },
          { key: "policy", title: "Policy", narrow: "keep", render: (r) => <Pill kind={r.tone}>{r.policy}</Pill> },
        ]} />
      )}</TableRows>
    </Section>
  );
}

/** Not an alert: it names what was typed, so it would be read out again for every key. The field and Save carry it instead. */
const Problem = ({ id, text }: { id: string; text: string }) => <div class="hint" id={id}><span style={{ color: "var(--danger-ink)" }}>{text}</span></div>;

function PolicyForm({ v, onSaved }: { v: OrgFederation; onSaved: (v: OrgFederation) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [d, paintDraft] = useState<PolicyDraft>(() => draftFromPolicy(v.policy));
  const latestDraft = useRef(d);
  const allowId = useId(), denyId = useId();
  const writing = useRef(false);
  const [busy, wrap] = useBusy();
  const setDraft = (next: PolicyDraft) => { latestDraft.current = next; paintDraft(next); };
  // A teammate's newer policy, once it was refused for it and shown. The next save is made from it.
  const [met, setMet] = useState<FederationPolicy>();
  // Read again while somebody types: that stays, what they did not touch follows, and what both changed is shown.
  const from = useRef(v.policy);
  useLayoutEffect(() => {
    if (from.current === v.policy) return;
    const { next, clash } = keepTyped(latestDraft.current, draftFromPolicy(from.current), draftFromPolicy(v.policy));
    from.current = v.policy;
    setDraft(next);
    setMet(now => clash.length ? v.policy : now?.updatedAt === v.policy.updatedAt ? now : undefined);
  }, [v.policy]);
  const errors = useMemo(() => validatePolicy(d), [d]);
  const dirty = policyDirty(d, v.policy);
  const set = <K extends keyof PolicyDraft>(k: K, x: PolicyDraft[K]) => {
    if (!writing.current) setDraft({ ...latestDraft.current, [k]: x });
  };
  const save = async () => {
    const current = latestDraft.current;
    if (writing.current || !policyDirty(current, v.policy) || Object.keys(validatePolicy(current)).length) return;
    writing.current = true;
    try {
      await wrap(async () => {
        let next: OrgFederation | undefined;
        const base = met ?? v.policy;
        await run({ done: "Federation settings saved", fail: e => {
          const now = newerValues(e);
          if (!now) return undefined;
          const theirs = normOrgFederation({ policy: now.policy }).policy, was = draftFromPolicy(base), their = draftFromPolicy(theirs);
          setMet(theirs);
          // What this person did not touch becomes theirs, since these are saved together.
          setDraft({ enabled: current.enabled === was.enabled ? their.enabled : current.enabled, allow: current.allow === was.allow ? their.allow : current.allow, deny: current.deny === was.deny ? their.deny : current.deny });
          return SAVED_FIRST;
        } }, async () => (next = await api.putOrgFederation(org, policyBody(current), base.updatedAt ?? 0)));
        if (!next) return;
        from.current = next.policy;
        setDraft(draftFromPolicy(next.policy));
        setMet(undefined);
        onSaved(next);
      });
    } finally { writing.current = false; }
  };
  return (
    <Section title="Mail outside the organisation" sub={v.portal.host ? `this portal is ${v.portal.host}` : "only this portal's own organisations"}
      right={<Button disabled={busy || !dirty || !!errors.allow || !!errors.deny} describedBy={[errors.allow && allowId, errors.deny && denyId].filter(Boolean).join(" ") || undefined} onClick={save}>Save federation settings</Button>}>
      <NewerNote rows={met ? [{ label: "Exchange mail", now: met.enabled ? "on" : "off" }, { label: "Allow", now: met.allow.join(", ") || "nobody" }, { label: "Deny", now: met.deny.join(", ") || "nobody" }] : []} />
      <Toggle label="Exchange mail and direct messages with the portals and organisations below" on={d.enabled} disabled={busy} onChange={(x) => set("enabled", x)} />
      <div style={{ maxWidth: 560, display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
        <div>
          <TextArea label="Allow" rows={3} mono value={d.allow} disabled={busy} onInput={(x) => set("allow", x)} placeholder={"partner.example.com\nlocal/research"}
            {...(errors.allow ? { invalid: true, describedBy: allowId } : { hint: ENTRY_HINT })} />
          {errors.allow && <Problem id={allowId} text={errors.allow} />}
        </div>
        <div>
          <TextArea label="Deny (wins over allow)" rows={2} mono value={d.deny} disabled={busy} onInput={(x) => set("deny", x)} placeholder="partner.example.com/sales" invalid={!!errors.deny} describedBy={denyId} />
          {errors.deny && <Problem id={denyId} text={errors.deny} />}
        </div>
        <Note icon="info">Both sides have to allow each other. Mail from another portal never starts a bot on its own: it waits for the bot's owner. Channels stay inside the organisation.</Note>
      </div>
      {v.policy.updatedAt ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Last changed {fmtTime(v.policy.updatedAt)}.</div> : null}
    </Section>
  );
}

function ReadOnly({ v }: { v: OrgFederation }) {
  return (
    <Section title="Mail outside the organisation" right={<Pill>{v.policy.enabled && v.policy.allow.length ? "On" : "Off"}</Pill>}>
      <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{policySummary(v.portal, v.policy)}</div>
      <Note icon="lock">Only owners and admins can change whom the organisation exchanges mail with.</Note>
    </Section>
  );
}

/** Where the signed-in person's mail from outside their organisations arrives, and their address for other portals. */
/** `onThere` hears whether there is anything to show, for the page that holds it. */
export function OutsideMail({ onThere }: RenderableProps<{ onThere?: (there: boolean) => void }>) {
  const s = useSession();
  const res = useResource(() => api.myFederation(), [s.me.orgs.length], false, ["tree"]);
  const there = !!res.error || !!res.data?.portal.enabled;
  useEffect(() => { onThere?.(there); }, [there]);
  return <Async res={res} rows={1}>{(v) => (v && v.portal.enabled ? <OutsideMailForm v={v} onSaved={(n) => res.set(n)} /> : null)}</Async>;
}

function OutsideMailForm({ v, onSaved }: { v: MyFederation; onSaved: (v: MyFederation) => void }) {
  const s = useSession();
  const [busy, wrap] = useBusy();
  const saving = useRef(false);
  const knownLabel = (org: Pick<MeOrg, "id" | "name" | "slug">) => {
    const name = org.name.trim().toLowerCase();
    const peers = s.me.orgs.filter(o => o.name.trim().toLowerCase() === name);
    // The receipt must match an exact visible membership, not another org with the same display name.
    return peers.length > 1 && peers.some(o => bare(o.id) === bare(org.id) && o.name === org.name && o.slug === org.slug)
      && peers.every(o => typeof o.slug === "string" && isEntry(`local/${o.slug}`))
      && new Set(peers.map(o => o.slug)).size === peers.length
      ? `${org.name} · ${org.slug}` : org.name;
  };
  const arrivalLabel = v.receiveOrg ? knownLabel(v.receiveOrg) : undefined;
  const options = [{ value: "", label: `Default (${v.chosen ? "the oldest" : arrivalLabel ?? "none"})` },
    ...s.me.orgs.map((o) => ({ value: bare(o.id), label: knownLabel(o) }))];
  const pick = async (value: string) => {
    if (saving.current) return;
    saving.current = true;
    try {
      await wrap(async () => {
        let next: MyFederation | undefined;
        await run({ done: "Saved where outside mail arrives" }, async () => (next = await api.putMyFederation(value || null)));
        if (next) onSaved(next);
      });
    } finally { saving.current = false; }
  };
  return (
    <Section title="Mail from outside your organisations" sub={arrivalLabel !== undefined ? `arrives in ${arrivalLabel}` : undefined}>
      <KV keyWidth={130} rows={[["Your address", <code key="a">{v.address}</code>]]} />
      {s.me.orgs.length > 1 && (
        <div style={{ maxWidth: 320 }}>
          <Select label="Arrives in" value={v.chosen ? bare(v.chosen) : ""} options={options} disabled={busy} onChange={pick} />
        </div>
      )}
    </Section>
  );
}
