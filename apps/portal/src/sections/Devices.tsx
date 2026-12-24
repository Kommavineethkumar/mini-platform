import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Card, Icon, Segmented, Table, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, SearchBox, StatusPill, confirmDialog, run, toast, useResource, PageHead } from "../kitx";
import { can, canOpenSection } from "../perms";
import { useSession } from "../session";
import { bare } from "../util";
import { osName } from "../adminWords";
import type { Device } from "../types";
import { Rows, TableRows } from "../moves";

export function Devices() {
  const s = useSession();
  return <ScopedDevices key={JSON.stringify([s.account, s.me.user.id, s.org.id, s.role])} s={s} />;
}

function ScopedDevices({ s }: { s: ReturnType<typeof useSession> }) {
  const org = bare(s.org.id);
  const [scope] = useState(() => new AbortController());
  useLayoutEffect(() => () => scope.abort(), [scope]);
  const res = useResource(() => api.devices(org), [org], false, ["members"]);
  const [f, setF] = useState<"all" | "pending" | "revoked">("all");
  const pendingDevices = useRef(new Set<string>());
  const [pending, setPending] = useState<string[]>([]);
  const manage = can(s.role, "members.manage");
  const canAct = () => manage && !scope.signal.aborted && api.getAccount() === s.account;
  const visible = res.loading || res.error ? { ...res, data: undefined } : res;
  const all = res.data ?? [];
  const latest = useRef(all);
  latest.current = all;
  const waiting = all.filter((d) => d.status === "pending");
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const owner = (d: Device) => d.ownerName || s.nameOf(d.userId);
  // Find narrows by the device's name, its owner or its OS; it shows once the list is long enough to need it.
  const matches = (d: Device) => !words || [d.name, owner(d), d.os].some((v) => (v ?? "").toLowerCase().includes(words));
  const rows = (f === "all" ? all : all.filter((d) => d.status === f)).filter(matches);
  const findable = all.length > 5 || words !== "";
  // The filter only shows when there is something to tell apart (or one is already set).
  const statuses = new Set(all.map((d) => d.status)).size;
  const refresh = async () => { await res.reload(); if (!scope.signal.aborted) await s.refreshBadges(); };
  // PTL-38: a decided device links to its audit entries (device.approve / device.revoke name the device as their target).
  const seesAudit = canOpenSection("audit", s.role, s.isOperator);
  const auditLink = (d: Device) => seesAudit && d.status !== "pending"
    ? <Button size="sm" kind="ghost" label={`See the audit entry for ${d.name}`} onClick={() => s.go("audit", { action: "device", target: d.id, range: "all" })}>See audit</Button> : null;

  const withDeviceAction = async (d: Device, action: () => Promise<unknown>) => {
    if (!canAct() || pendingDevices.current.has(d.id)) return;
    const current = latest.current.find(row => row.id === d.id);
    if (!current || current.status !== d.status || current.name !== d.name || current.userId !== d.userId || owner(current) !== owner(d)) {
      toast("This device changed. Review its current status before trying again.", "error");
      return;
    }
    pendingDevices.current.add(d.id);
    setPending([...pendingDevices.current]);
    try { await action(); }
    finally {
      pendingDevices.current.delete(d.id);
      if (!scope.signal.aborted) setPending([...pendingDevices.current]);
    }
  };
  const approve = (d: Device) => {
    if (d.status !== "pending") return;
    return withDeviceAction(d, () => run({ done: `${d.name} approved`, signal: scope.signal }, () => api.approveDevice(org, d.id), refresh));
  };
  const revoke = async (d: Device) => {
    if (!canAct() || pendingDevices.current.has(d.id)) return;
    const deny = d.status === "pending";
    if (!(await confirmDialog({
      title: `${deny ? "Deny" : "Revoke"} ${d.name}?`,
      body: deny ? `This device will stay blocked from signing in to ${s.org.name}.`
        : `${owner(d)} will be signed out of ${s.org.name} on this device. Their other devices are not affected.`,
      confirmLabel: deny ? "Deny device" : "Revoke device", signal: scope.signal,
    }))) return;
    await withDeviceAction(d, () => run({ done: `${d.name} ${deny ? "denied" : "revoked"}`, signal: scope.signal }, () => api.revokeDevice(org, d.id), refresh));
  };

  return (
    <Page>
      <PageHead title="Devices" count={visible.data ? all.length : undefined} sub={visible.data ? (waiting.length ? `${waiting.length} waiting for approval` : "No devices are waiting.") : res.loading ? <span role="status">Checking device approvals…</span> : s.org.name}
        more={[{ label: "Open device policy", icon: "shield", onClick: () => s.go("policies", { area: "devices" }) }]} />
      {!manage && <Note icon="lock">Only owners and admins can approve or revoke devices.</Note>}
      {/* What needs a decision sits above the list, and only while something does. */}
      {!res.loading && (res.error || waiting.length > 0) && (
        <section aria-label="Waiting for approval" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <h3 style={{ margin: 0, fontSize: "var(--fs-title)", fontWeight: 650 }}>Waiting for approval</h3>
            {res.error ? <div><p role="status">Mini couldn’t check waiting devices.</p>
                <Button size="sm" onClick={() => void res.reload()}>Retry device check</Button>
              </div>
              : (
              <Rows as="div" keys={waiting.map((d) => d.id)} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
                {waiting.map((d) => (
                  <Card key={d.id} style={{ padding: "var(--sp-3)", display: "flex", gap: "var(--sp-25)", alignItems: "center" }}>
                    <Icon name="laptop" size={16} color="var(--muted)" />
                    <div style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}><div style={{ fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{d.name}</div><div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{owner(d)} · {osName(d.os)}</div></div>
                    {manage && <Button size="sm" disabled={pending.includes(d.id)} onClick={() => approve(d)}>Approve</Button>}
                  </Card>
                ))}
              </Rows>
            )}
        </section>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", minWidth: 0 }}>
        {visible.data && findable && <SearchBox value={q} onInput={setQ} placeholder="Find a device" page />}
        {(statuses > 1 || f !== "all") && <Segmented kind="choice" label="Filter" value={f} onChange={setF} items={[{ value: "all", label: "All" }, { value: "pending", label: visible.data ? `Waiting · ${waiting.length}` : "Waiting" }, { value: "revoked", label: "Revoked" }]} />}
        <Async res={visible} isEmpty={() => rows.length === 0} empty={<EmptyState icon="laptop" title={words ? "No devices match" : f === "all" ? "No devices yet" : "No devices here"} sub={words ? "Try a device name, an owner or an OS." : "A device appears when someone signs in to this organisation from Mini."}
          action={words || f !== "all" ? <Button onClick={() => { setQ(""); setF("all"); }}>Show all devices</Button> : undefined} />}>
          {() => (
            <TableRows keys={rows.map((d) => d.id)} view={f}><Table label="Devices" rows={rows} columns={[
              { key: "n", title: "Device", render: (d) => <span style={{ display: "inline-flex", gap: "var(--sp-2)", alignItems: "center" }}><Icon name="laptop" size={14} /><b style={{ fontWeight: "var(--fw-semibold)" }}>{d.name}</b></span> },
              { key: "o", title: "Owner", render: owner },
              { key: "os", title: "OS", render: (d) => osName(d.os) },
              { key: "v", title: "Mini", width: 110, render: (d) => <span class="num">{d.miniVersion}</span> },
              { key: "s", title: "Status", width: 110, render: (d) => <StatusPill status={d.status} /> },
              { key: "seen", title: "Last seen", width: 100, render: (d) => <span class="muted">{d.lastSeenAt ? ago(d.lastSeenAt) : "Never"}</span> },
              ...(seesAudit ? [{ key: "audit", title: <span class="sr-only">Audit log</span>, width: 100, align: "right" as const, render: auditLink }] : []),
              ...(manage ? [{ key: "a", title: <span class="sr-only">Actions</span>, width: 150, align: "right" as const, render: (d: Device) => d.status === "pending" ? <span style={{ display: "inline-flex", gap: "var(--sp-15)" }}><Button size="sm" kind="danger" disabled={pending.includes(d.id)} onClick={() => revoke(d)}>Deny</Button><Button size="sm" disabled={pending.includes(d.id)} onClick={() => approve(d)}>Approve</Button></span> : d.status === "approved" ? <Button size="sm" disabled={pending.includes(d.id)} onClick={() => revoke(d)}>Revoke</Button> : d.status === "revoked" ? <span class="muted">Ask them to sign in again in Mini.</span> : null }] : []),
            ]} /></TableRows>
          )}
        </Async>
      </div>
    </Page>
  );
}
