// Requests (A3): one inbox for everything that needs a decision, with the who -> agent -> resource chain.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ApprovalRequest } from "@mini/types";
import { Badge, Button, Empty, ErrorNote, Icon, KV, Pill, Segmented, Select, Tile } from "@mini/kit";
import { api } from "../../api/client";
import { actorLabel } from "../common/actors";
import { appNames, useApps, useContexts } from "../common/data";
import { expiresIn, formatCountdown, fullTime } from "../common/format";
import { useAction, useLoad, useNow } from "../common/hooks";
import { pendingRequests } from "../../state";
import { connection } from "../../state/store";
import { orgName } from "../common/scopes";
import { ErrorState, Loading, Page } from "../common/ui";
import type { PageProps } from "../common/shell";
import { KIND_META, RISK_META, buildLimits, chain, decidable, decidedGroups, decisionsFor, detailView, rowTitle, siteOf, statusPill, waiting, type LimitChoice } from "./logic";

export function RequestsPage(props: PageProps) {
  const list = useLoad(() => api.requests("all"), [pendingRequests.value]);
  const apps = useApps();
  const tree = useContexts();
  const [tab, setTab] = useState<"waiting" | "decided">("waiting");
  const routeId = typeof props.params?.id === "string" && props.params.id ? (props.params.id as string) : typeof props.params?.sub === "string" && props.params.sub ? (props.params.sub as string) : undefined;
  const [sel, setSel] = useState<string | undefined>(routeId);

  // Live: the shell store refreshes `pendingRequests` on request.created / request.decided events, which
  // re-runs the load above. Poll every 3 s while the events socket is down, and slowly as a safety net.
  const offline = connection.value !== "online";
  useEffect(() => {
    const t = setInterval(() => void list.reload(), offline ? 3_000 : 20_000);
    return () => clearInterval(t);
  }, [offline]);

  const all = list.data ?? [];
  const names = appNames(apps.data);
  const pending = waiting(all);
  const now = useNow(1000, pending.length > 0 || tab === "waiting");
  const groups = useMemo(() => decidedGroups(all, now), [all, Math.floor(now / 60_000)]);
  const rows = tab === "waiting" ? pending : groups.flatMap((g) => g.items);
  const current = all.find((r) => r.id === sel) ?? rows[0];

  useEffect(() => {
    if (routeId) {
      setSel(routeId);
      const r = all.find((x) => x.id === routeId);
      if (r) setTab(r.status === "pending" ? "waiting" : "decided");
    }
  }, [routeId, list.data === undefined]);

  return (
    <Page>
      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        <div style={{ width: 360, flex: "none", borderRight: "1px solid var(--hair)", display: "flex", flexDirection: "column", minHeight: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "16px 16px 10px" }}>
            <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650 }}>Requests</h1>
            <Badge>{String(pending.length).padStart(2, "0")}</Badge>
            <span style={{ flex: 1 }} />
            <Segmented label="Requests view" value={tab} onChange={(v) => { setTab(v); setSel(undefined); }} items={[{ value: "waiting", label: "Waiting" }, { value: "decided", label: "Decided" }]} />
          </div>
          <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "0 8px 12px" }}>
            {list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} />
              : list.loading && !list.data ? <div style={{ padding: 8 }}><Loading /></div>
              : tab === "waiting" ? (
                pending.length === 0
                  ? <Empty icon="check" title="Nothing waiting" sub="When an app or the agent needs you, it shows here and in the island." />
                  : pending.map((r) => <Row r={r} names={names} now={now} selected={current?.id === r.id} onClick={() => setSel(r.id)} />)
              ) : groups.length === 0 ? <Empty icon="clock" title="No decisions yet" sub="Requests you allow or deny are kept here." />
              : groups.map((g) => (
                <div>
                  <div class="cap" style={{ padding: "12px 8px 4px" }}>{g.heading}</div>
                  {g.items.map((r) => <Row r={r} names={names} now={now} selected={current?.id === r.id} onClick={() => setSel(r.id)} />)}
                </div>
              ))}
          </div>
        </div>
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "auto" }}>
          {current
            ? <Detail key={current.id} r={current} names={names} now={now} orgOf={(id) => orgName(tree.data, id.replace(/^org:/, ""))}
                onDecided={(msg) => { props.toast(msg); setSel(undefined); void list.reload(); }} />
            : <div style={{ paddingTop: 80 }}><Empty icon="shield" title="Select a request" sub="Pick one on the left to see who is asking and what happens if you allow it." /></div>}
        </div>
      </div>
    </Page>
  );
}

function Row({ r, names, now, selected, onClick }: { r: ApprovalRequest; names: Record<string, string>; now: number; selected: boolean; onClick: () => void }) {
  const k = KIND_META[r.kind];
  const st = statusPill(r);
  return (
    <button type="button" class="row" onClick={onClick} aria-current={selected ? "true" : undefined}
      style={{ height: "auto", width: "100%", border: 0, textAlign: "left", alignItems: "flex-start", gap: 10, padding: "10px 10px", margin: "2px 0", background: selected ? "var(--sel)" : "transparent", borderRadius: 10 }}>
      <Tile icon={k.icon} size={30} radius={9} color="var(--muted)" bg="var(--wash)" />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{rowTitle(r, names)}</span>
        <span style={{ display: "block", fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.summary}</span>
        <span class="muted" style={{ display: "block", fontSize: 11.5, marginTop: 2 }}>
          {r.status === "pending" ? (r.routedTo === "user" ? expiresIn(r.expiresAt, now) : "Sent to your organisation's admins") : `${fullDay(r.decidedAt ?? r.createdAt)}`}
        </span>
      </span>
      {r.status === "pending" ? (r.routedTo !== "user" ? <Pill kind="progress" icon="org">Admin</Pill> : <Pill kind={k.pill}>{k.label}</Pill>) : <Pill kind={st.kind}>{st.text}</Pill>}
    </button>
  );
}

const fullDay = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });

function Detail({ r, names, now, orgOf, onDecided }: { r: ApprovalRequest; names: Record<string, string>; now: number; orgOf: (id: string) => string | undefined; onDecided: (msg: string) => void }) {
  const k = KIND_META[r.kind];
  const risk = RISK_META[r.risk];
  const dv = detailView(r.detail);
  const nodes = chain(r, names);
  const site = siteOf(r);
  const [limits, setLimits] = useState<LimitChoice>({ for: "default", where: "default" });
  const act = useAction();
  const canDecide = decidable(r, now);
  const routed = r.routedTo !== "user";
  const st = statusPill(r);

  const decide = async (d: ReturnType<typeof decisionsFor>[number]) => {
    const res = await act.run(() => api.decide(r.id, d.decision, d.decision === "deny" ? undefined : buildLimits(limits)));
    if (res) onDecided(d.decision === "deny" ? "Denied" : d.decision === "allow_always" ? "Allowed, and a rule was added" : d.decision === "allow_task" ? "Allowed for this task" : d.label === "Fill once" ? "Filled once" : "Allowed once");
  };

  return (
    <div style={{ minHeight: "100%", display: "flex", flexDirection: "column" }}>
      <div style={{ flex: 1, padding: "20px 24px", display: "flex", flexDirection: "column", gap: 16, maxWidth: 860 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <Tile icon={k.icon} size={40} radius={11} color="var(--agent-ink)" bg="var(--wash)" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 650, letterSpacing: "-.005em" }}>{r.summary}</h2>
            <div class="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{k.label} · {actorLabel(r.actor, names)} · asked {fullDay(r.createdAt)}</div>
          </div>
          <Pill kind={risk.pill}>{risk.label} risk</Pill>
          {r.status === "pending"
            ? <Pill kind={r.expiresAt > now ? "warn" : "neutral"} icon="clock">{formatCountdown(r.expiresAt, now)}</Pill>
            : <Pill kind={st.kind}>{st.text}</Pill>}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }} aria-label="Who is asking">
          {nodes.map((n, i) => (
            <>
              {i > 0 && <span style={{ color: "var(--faint)", display: "flex" }}><Icon name="right" size={13} /></span>}
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 10px 5px 6px", borderRadius: 10, background: "var(--fill)" }}>
                <Tile icon={n.icon} size={24} radius={7} color="var(--muted)" />
                <span style={{ lineHeight: 1.2, fontSize: 12.5 }}>{n.label}{n.sub && <span class="muted" style={{ display: "block", fontSize: 11 }}>{n.sub}</span>}</span>
              </span>
            </>
          ))}
        </div>

        <div class="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          <div class="cap">{r.status === "pending" ? "What happens if you allow" : "What was asked"}</div>
          {dv.text && <div style={{ fontSize: 13.5 }}>{dv.text}</div>}
          {dv.rows.length > 0 && <KV keyWidth={160} rows={dv.rows.map(([a, b]) => [a, <span class={/^(Input|Arguments)/.test(a) ? "mono" : ""} style={{ fontSize: 12.5 }}>{b}</span>])} />}
          {!dv.text && dv.rows.length === 0 && <div class="muted" style={{ fontSize: 12.5 }}>No more detail was given. {r.action ? `It wants to run ${r.action}.` : r.capability ? `It wants to use ${r.capability}.` : ""}</div>}
          <div class="muted" style={{ fontSize: 12 }}>Every decision is saved in Activity.</div>
        </div>

        {dv.checks.length > 0 && (
          <div class="card" style={{ padding: 16 }}>
            <div class="cap" style={{ marginBottom: 8 }}>Checks</div>
            {dv.checks.map((c) => (
              <div style={{ display: "flex", gap: 8, fontSize: 13, padding: "3px 0" }}>
                <span style={{ color: c.ok === true ? "var(--ok)" : c.ok === "warn" ? "var(--warn-ink)" : "var(--danger)", display: "flex" }}><Icon name={c.ok === true ? "check" : "warn"} size={14} /></span>{c.text}
              </div>
            ))}
          </div>
        )}

        {canDecide && (r.kind === "action" || r.kind === "capability" || r.kind === "credential") && (
          <div class="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <div class="cap">Limits if you allow</div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Select width={220} label="How long" value={limits.for} onChange={(v) => setLimits({ ...limits, for: v })}
                options={[{ value: "default", label: "Standard for this choice" }, { value: "15m", label: "15 minutes" }, { value: "1h", label: "1 hour" }, { value: "day", label: "24 hours" }]} />
              {site && <Select width={220} label="Where" value={limits.where} onChange={(v) => setLimits({ ...limits, where: v })}
                options={[{ value: "default", label: "As asked" }, { value: "site", label: `Only ${site}` }, { value: "any", label: "Any site" }]} />}
            </div>
            <div class="muted" style={{ fontSize: 12 }}>Limits narrow the grant. They do not apply to Deny.</div>
          </div>
        )}
        {routed && r.status === "pending" && (
          <div role="status" style={{ display: "flex", gap: 10, padding: "10px 12px", borderRadius: 10, background: "var(--progress-wash)", fontSize: 13 }}>
            <Icon name="org" size={15} /><span>Waiting for {orgOf(r.routedTo) ?? "your organisation"}'s admins to decide. You will see the outcome here.</span>
          </div>
        )}
        {r.status !== "pending" && (
          <KV keyWidth={160} rows={[
            ["Outcome", st.text],
            ["Decided by", r.decidedBy ?? (r.status === "expired" ? "No one. It expired." : "Unknown")],
            ["When", r.decidedAt ? fullTime(r.decidedAt) : "Unknown"],
            ...(r.limits && Object.keys(r.limits).length ? [["Limits", JSON.stringify(r.limits)] as [string, string]] : []),
          ]} />
        )}
        <ErrorNote error={act.error} />
      </div>

      {r.status === "pending" && (
        <div style={{ position: "sticky", bottom: 0, background: "var(--ground)", borderTop: "1px solid var(--hair)", padding: "12px 24px", display: "flex", alignItems: "center", gap: 8 }}>
          <span class="muted" style={{ flex: 1, fontSize: 12, display: "flex", gap: 6, alignItems: "center" }}><Icon name="shield" size={13} />Shown by Mini, not the page. Saved to Activity.</span>
          {canDecide
            ? decisionsFor(r.kind).map((d) => <Button kind={d.primary ? "primary" : ""} disabled={act.busy} onClick={() => decide(d)}>{d.label}</Button>)
            : <span class="muted" style={{ fontSize: 12.5 }}>{routed ? "An admin decides this one." : "This request expired."}</span>}
        </div>
      )}
    </div>
  );
}
