import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Card, Icon, Segmented, Table, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, MoreMenu, Note, Page, SearchBox, StatusPill, confirmDialog, run, toast, useNow, useResource, PageHead } from "../kitx";
import { can, canOpenSection } from "../perms";
import { useNarrow } from "../fitTable";
import { useSession } from "../session";
import { bare, plural } from "../util";
import { osName } from "../adminWords";
import { waitingWords } from "../sla";
import { approvedAllWords, sameNameInUse, waitingGroups } from "../waitingDevices";
import "./admin.css";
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
  const [f, setF] = useState<"all" | "approved" | "revoked">("all");
  const pendingDevices = useRef(new Set<string>());
  const [pending, setPending] = useState<string[]>([]);
  const manage = can(s.role, "members.manage");
  const canAct = () => manage && !scope.signal.aborted && api.getAccount() === s.account;
  const visible = res.loading || res.error ? { ...res, data: undefined } : res;
  const all = res.data ?? [];
  const latest = useRef(all);
  latest.current = all;
  // A device that waits stands once, above the list, with both answers; the list holds the ones already decided.
  const groups = waitingGroups(all);
  const waiting = groups.flatMap((g) => g.devices);
  const decided = all.filter((d) => d.status !== "pending");
  const now = useNow(60_000);
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const owner = (d: Device) => d.ownerName || s.nameOf(d.userId);
  // Find narrows by the device's name, its owner or its OS; it shows once the list is long enough to need it.
  const matches = (d: Device) => !words || [d.name, owner(d), d.os].some((v) => (v ?? "").toLowerCase().includes(words));
  const rows = (f === "all" ? decided : decided.filter((d) => d.status === f)).filter(matches);
  const waitingMatches = words ? waiting.filter(matches).length : 0;
  const findable = decided.length > 5 || words !== "";
  // The filter only shows when there is something to tell apart (or one is already set).
  const statuses = new Set(decided.map((d) => d.status)).size;
  const refresh = async () => { await res.reload(); if (!scope.signal.aborted) await s.refreshBadges(); };
  // PTL-38: a decided device links to its audit entries (device.approve / device.revoke name the device as their target).
  const seesAudit = canOpenSection("audit", s.role, s.isOperator);
  const openAudit = (d: Device) => s.go("audit", { action: "device", target: d.id, range: "all" });
  const auditLink = (d: Device) => seesAudit ? <Button size="sm" kind="ghost" label={`See the audit entry for ${d.name}`} onClick={() => openAudit(d)}>See audit</Button> : null;
  // Under 600 px seven columns scroll sideways and hide Revoke: the device, its state and its button stay, the rest goes under its name.
  const [box, narrow] = useNarrow();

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
  /** Every waiting device of one person, after one question that names them. Each is its own request, so one that fails keeps waiting. */
  const approveAll = async (devices: Device[]) => {
    const who = owner(devices[0]);
    if (!canAct() || !(await confirmDialog({ title: `Approve all ${devices.length} devices for ${who}?`, danger: false, signal: scope.signal, confirmLabel: "Approve all",
      body: `${devices.map((d) => d.name).join(", ")}. ${who} can then use ${s.org.name} on each of them.` })) || !canAct()) return;
    const same = devices.every((d) => latest.current.some((row) => row.id === d.id && row.status === d.status && row.name === d.name && row.userId === d.userId) && !pendingDevices.current.has(d.id));
    if (!same) { toast("These devices changed. Review them before trying again.", "error"); return; }
    for (const d of devices) pendingDevices.current.add(d.id);
    setPending([...pendingDevices.current]);
    let done = 0;
    try {
      for (const d of devices) {
        if (!canAct()) return;
        try { await api.approveDevice(org, d.id); done++; } catch { /* it keeps waiting, and the line below counts it */ }
      }
      if (scope.signal.aborted) return;
      toast(approvedAllWords(done, devices.length), done === devices.length ? "ok" : "error");
      await refresh();
    } finally {
      for (const d of devices) pendingDevices.current.delete(d.id);
      if (!scope.signal.aborted) setPending([...pendingDevices.current]);
    }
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
      <PageHead title="Devices" sub={visible.data ? (waiting.length ? <><span class="num">{waiting.length}</span> waiting for approval{decided.length > 0 && <> · {plural(decided.length, "other device")}</>}</> : <>{all.length > 0 && <>{plural(all.length, "device")} · </>}No devices are waiting.</>) : res.loading ? <span role="status">Checking device approvals…</span> : s.org.name}
        more={[{ label: "Open device policy", icon: "shield", onClick: () => s.go("policies", { area: "devices" }) }]} />
      {!manage && <Note icon="lock">Only owners and admins can approve or revoke devices.</Note>}
      {/* What needs a decision sits above the list, and only while something does. */}
      {!res.loading && (res.error || waiting.length > 0) && (
        <section aria-label="Waiting for approval" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <h3 style={{ margin: 0, fontSize: "var(--fs-title)", fontWeight: "var(--fw-semibold)" }}>Waiting for approval</h3>
            {res.error ? <div><p role="status">Mini couldn’t check waiting devices.</p>
                <Button size="sm" onClick={() => void res.reload()}>Retry device check</Button>
              </div>
              : (
              <Rows as="div" keys={groups.map((g) => g.userId)} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
                {groups.map(({ userId, devices }) => (
                  <Card key={userId} style={{ padding: 0 }}>
                    {devices.length > 1 && <div class="adm-wait">
                      <div class="adm-wait-words"><b>{owner(devices[0])}</b><span class="muted">{devices.length} devices</span></div>
                      {manage && <span class="adm-wait-acts"><Button size="sm" label={`Approve all devices for ${owner(devices[0])}`} disabled={devices.some((d) => pending.includes(d.id))} onClick={() => void approveAll(devices)}>Approve all</Button></span>}
                    </div>}
                    {devices.map((d) => <div key={d.id} class="adm-wait">
                      <Icon name="laptop" size={16} color="var(--muted)" />
                      <div class="adm-wait-words"><b>{d.name}</b><span class="muted">{[devices.length > 1 ? "" : owner(d), osName(d.os), d.createdAt ? waitingWords(d.createdAt, now) : ""].filter(Boolean).join(" · ")}</span>
                        {sameNameInUse(d, all) && <span class="adm-wait-same">{owner(d)} already uses a device with this name.</span>}</div>
                      {manage && <span class="adm-wait-acts">
                        <Button size="sm" label={`Deny ${d.name}`} disabled={pending.includes(d.id)} onClick={() => revoke(d)}>Deny</Button>
                        <Button size="sm" label={`Approve ${d.name}`} disabled={pending.includes(d.id)} onClick={() => approve(d)}>Approve</Button>
                      </span>}
                    </div>)}
                  </Card>
                ))}
              </Rows>
            )}
        </section>
      )}
      <div ref={box} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", minWidth: 0 }}>
        {visible.data && findable && <SearchBox value={q} onInput={setQ} placeholder="Find a device" page />}
        {(statuses > 1 || f !== "all") && <Segmented kind="choice" label="Filter" value={f} onChange={setF} items={[{ value: "all", label: "All" }, { value: "approved", label: "Approved" }, { value: "revoked", label: "Revoked" }]} />}
        {/* With every device waiting, the list below would only say that it is empty. */}
        {!(visible.data && decided.length === 0 && waiting.length > 0 && !words) && <Async res={visible} isEmpty={() => rows.length === 0} empty={<EmptyState icon="laptop" title={words ? "No devices match" : f === "all" ? "No devices yet" : "No devices here"} sub={waitingMatches > 0 ? `${plural(waitingMatches, "device")} waiting above ${waitingMatches === 1 ? "matches" : "match"}.` : words ? "Try a device name, an owner or an OS." : "A device appears when someone signs in to this organisation from Mini."}
          action={words || f !== "all" ? <Button onClick={() => { setQ(""); setF("all"); }}>Show all devices</Button> : undefined} />}>
          {() => (
            <TableRows lead={!narrow} keys={rows.map((d) => d.id)} view={f}><Table label="Devices" rows={rows} columns={narrow ? [
              { key: "n", title: "Device", render: (d: Device) => <div class="portal-cell"><b>{d.name}</b><span class="muted">{owner(d)} · {osName(d.os)}{d.lastSeenAt ? ` · seen ${ago(d.lastSeenAt)}` : ""}{d.miniVersion ? ` · Mini ${d.miniVersion}` : ""}</span>
                {manage && d.status === "revoked" && <span class="muted">Ask them to sign in again in Mini.</span>}</div> },
              { key: "s", title: "Status", width: 100, render: (d: Device) => <StatusPill status={d.status} /> },
              ...(manage || seesAudit ? [{ key: "a", title: <span class="sr-only">Actions</span>, width: 116, align: "right" as const, render: (d: Device) => <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--sp-05)" }}>
                {manage && d.status === "approved" && <Button size="sm" disabled={pending.includes(d.id)} onClick={() => revoke(d)}>Revoke</Button>}
                {seesAudit && <MoreMenu label={`More for ${d.name}`} items={[{ label: "See audit", icon: "history", onClick: () => openAudit(d) }]} />}
              </span> }] : []),
            ] : [
              { key: "n", title: "Device", render: (d) => <span class="pt-who"><Icon name="laptop" size={14} /><b class="pt-who-words pt-who-name" title={d.name}>{d.name}</b></span> },
              { key: "o", title: "Owner", render: (d) => <span class="pt-cell-cap" title={owner(d)}>{owner(d)}</span> },
              { key: "os", title: "OS", render: (d) => osName(d.os) },
              { key: "v", title: "Mini", width: 110, render: (d) => <span class="num">{d.miniVersion}</span> },
              { key: "s", title: "Status", width: 110, render: (d) => <StatusPill status={d.status} /> },
              { key: "seen", title: "Last seen", width: 100, render: (d) => <span class="muted">{d.lastSeenAt ? ago(d.lastSeenAt) : "Never"}</span> },
              ...(seesAudit ? [{ key: "audit", title: <span class="sr-only">Audit log</span>, width: 100, align: "right" as const, render: auditLink }] : []),
              ...(manage ? [{ key: "a", title: <span class="sr-only">Actions</span>, width: 150, align: "right" as const, render: (d: Device) => d.status === "approved" ? <Button size="sm" disabled={pending.includes(d.id)} onClick={() => revoke(d)}>Revoke</Button> : d.status === "revoked" ? <span class="muted">Ask them to sign in again in Mini.</span> : null }] : []),
            ]} /></TableRows>
          )}
        </Async>}
      </div>
    </Page>
  );
}
