// App detail sheet: description, publisher, slots, permissions in plain sentences, versions.
import type { ContextsTree } from "@mini/types";
import { Button, KV, Pill, Sheet } from "@mini/kit";
import { api } from "../../api/client";
import { capabilityInfo } from "../common/capabilities";
import { useLoad } from "../common/hooks";
import { AppIcon, Cap, Chips } from "../common/ui";
import { entryByline, entryStatus, sourceFrom, type RichEntry } from "./logic";

interface VersionRow { version: string; createdAt?: number; sha256?: string }

function useVersions(e: RichEntry) {
  return useLoad<VersionRow[]>(async () => {
    if (e.source === "local") return [{ version: e.version }];
    try {
      const v = await api.portal<any>(sourceFrom(e.source), "GET", `/packages/${encodeURIComponent(e.packageId)}/versions`);
      const arr: any[] = Array.isArray(v) ? v : Array.isArray(v?.versions) ? v.versions : [];
      const rows = arr.map((x) => ({ version: String(x.version), createdAt: x.createdAt ?? x.created_at, sha256: x.sha256 })).filter((x) => x.version);
      return rows.length ? rows : [{ version: e.version }];
    } catch {
      return [{ version: e.version }];
    }
  }, [e.packageId, e.source]);
}

export function AppDetail(props: {
  entry: RichEntry; tree: ContextsTree | undefined; onClose: () => void; onGet: () => void; onUpdate: () => void; onSettings: () => void;
}) {
  const e = props.entry;
  const status = entryStatus(e, props.tree);
  const versions = useVersions(e);
  const caps = e.capabilities ?? [];
  return (
    <Sheet title={e.name} sub={entryByline(e, props.tree)} width={440} onClose={props.onClose}
      footer={<>
        {e.installed && <Button onClick={props.onSettings}>Settings</Button>}
        {e.updateAvailable && <Button kind="primary" onClick={props.onUpdate}>Update to {e.version}</Button>}
        {!e.installed && <Button kind="primary" onClick={props.onGet}>Get</Button>}
      </>}>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <AppIcon icon={e.icon} appId={e.installed ? e.packageId : undefined} name={e.name} category={e.category} size={48} />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, color: "var(--muted)" }}>Version {e.version}</div>
          {status && <div style={{ marginTop: 4 }}><Pill kind={status.kind} dot={status.kind === "ok"}>{status.text}</Pill></div>}
        </div>
      </div>
      <p style={{ margin: 0, fontSize: 13 }}>{e.description || "No description."}</p>
      <KV keyWidth={110} rows={[
        ["Publisher", e.publisher],
        ["Category", e.category],
        ["From", e.source === "local" ? "Built into Mini" : "A connected portal"],
        ["Where", e.availability === "required" ? "Required here" : e.scopeKind === "public" ? "Everyone" : e.scopeKind],
      ]} />
      {e.slots && e.slots.length > 0 && <div><Cap>Where it can appear</Cap><Chips items={e.slots} /></div>}
      <div>
        <Cap>What it can do</Cap>
        {caps.length === 0
          ? <div class="muted" style={{ fontSize: 12.5 }}>{e.capabilities ? "It asks for no permissions." : "Its permissions are listed before it installs. You choose what to allow."}</div>
          : <ul style={{ margin: "4px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
              {caps.map((c) => { const i = capabilityInfo(c.id, c); return <li style={{ fontSize: 12.5 }}><span class="mono" style={{ fontWeight: 600 }}>{c.id}</span><span class="muted"> · {i.sentence}</span></li>; })}
            </ul>}
      </div>
      <div>
        <Cap>Versions</Cap>
        {versions.loading && !versions.data ? <div class="muted" style={{ fontSize: 12.5 }}>Loading...</div>
          : <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {(versions.data ?? []).map((v) => (
                <div style={{ display: "flex", gap: 8, fontSize: 12.5 }}>
                  <span class="num" style={{ fontWeight: 600 }}>{v.version}</span>
                  {v.version === e.version && <span class="muted">latest</span>}
                  {v.createdAt && <span class="muted" style={{ marginLeft: "auto" }}>{new Date(v.createdAt).toLocaleDateString()}</span>}
                </div>
              ))}
            </div>}
      </div>
    </Sheet>
  );
}
