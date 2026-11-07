import { Card, PageHead, Stat, Table } from "@mini/kit";
import * as api from "../portal";
import { Async, EmptyState, Note, Page, useResource } from "../kitx";
import { useSession } from "../session";
import { fmtDate } from "../util";

const LABELS: Record<string, string> = { users: "Users", orgs: "Organisations", organisations: "Organisations", packages: "Packages", listings: "Listings", devices: "Devices", invites: "Invites", audit: "Audit events", blobBytes: "Package storage", packageBytes: "Package storage", auditRows: "Audit events", versions: "Package versions" };
const pretty = (k: string) => LABELS[k] ?? k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
function fmtValue(k: string, v: number): string {
  if (/bytes$/i.test(k)) return v > 1e9 ? `${(v / 1e9).toFixed(1)} GB` : v > 1e6 ? `${(v / 1e6).toFixed(1)} MB` : `${Math.round(v / 1024)} KB`;
  return String(v);
}

export function Server() {
  const s = useSession();
  const stats = useResource(() => api.adminStats(), []);
  const orgs = useResource(() => api.adminOrgs(), []);
  if (!s.isOperator) return <Page><Note icon="lock">The Server section is for the portal operator.</Note></Page>;
  return (
    <Page>
      <PageHead title="Server" sub={`${s.portalHost || "This portal"} · every organisation it holds stays isolated`} />
      <Async res={stats} rows={2}>
        {(d) => {
          const tiles = Object.entries(d).filter(([, v]) => typeof v === "number" || typeof v === "string");
          return tiles.length ? (
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {tiles.map(([k, v]) => <Card key={k} style={{ flex: "1 1 160px", minWidth: 160, padding: 16 }}><Stat n={typeof v === "number" ? fmtValue(k, v) : String(v)} label={pretty(k)} /></Card>)}
            </div>
          ) : <EmptyState icon="server" title="No statistics reported" />;
        }}
      </Async>
      <div style={{ fontWeight: 650, fontSize: 13.5 }}>Organisations on this server</div>
      <Async res={orgs} isEmpty={(d) => d.length === 0} empty={<EmptyState icon="org" title="No organisations" sub="Organisations created on this portal appear here." />}>
        {(rows) => (
          <Table rows={rows} columns={[
            { key: "n", title: "Organisation", render: (o: any) => <b style={{ fontWeight: 600 }}>{o.name}</b> },
            { key: "s", title: "Short name", render: (o: any) => <span class="mono">{o.slug}</span> },
            { key: "m", title: "Members", width: 100, render: (o: any) => o.memberCount ?? o.members ?? "—" },
            { key: "c", title: "Created", width: 130, render: (o: any) => <span class="muted">{o.createdAt ? fmtDate(o.createdAt) : ""}</span> },
          ]} />
        )}
      </Async>
    </Page>
  );
}
