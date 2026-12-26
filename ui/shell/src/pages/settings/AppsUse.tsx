// Settings › Privacy and security › Apps: what each app may use, and the space it takes on this computer. By app or by permission; a row
// opens to say how each access was given, when an agent last used it, and to take back what Mini can also put back. It shows and revokes:
// nothing here grants, and a figure Mini cannot measure is not shown. The rules are in appsUseModel.ts.
import { useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, ErrorNote, Icon, Pill, SegBar, Segmented, Select } from "@mini/kit";
import type { Grant } from "@mini/types";
import { api } from "../../api/client";
import { apps as appsSignal, toast } from "../../state";
import { bytes } from "../common/format";
import { useAction, useLoad } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { USE_WINDOW_DAYS, holdText, holderUndoable, holdersText, type CapUse, type Holder, type RevokeApi } from "../common/touchMap";
import { useTouchRevoke, type Notify } from "../common/touchRevoke";
import { hereWords } from "../common/hereWords";
import { AppIcon, ErrorState, Loading } from "../common/ui";
import { SORTS, appUses, automaticLine, bigSize, permissionUses, reachLine, sortApps, spaceTotals, unusedLine, useByApp, usedLine, type AppUse, type PartId, type PermissionUse, type SortBy } from "./appsUseModel";
import { LongList } from "./LongList";
import { PutBacks, acrossAppsOf } from "./PrivacyTouch";
import { SectionHead, SettingGroup } from "./SettingsUi";
import "./appsUse.css";

type UseApi = RevokeApi & Pick<typeof api, "apps" | "grants" | "activity" | "appsStorage">;
const PART_COLOR: Readonly<Record<PartId, string>> = { saved: "var(--sys-accent)", files: "color-mix(in srgb, var(--sys-accent) 38%, var(--fill2))", server: "var(--ok)", copies: "var(--warn)", removed: "var(--hair3)" };
/** How many of the agents' calls are read; more than this and "none in 30 days" could be wrong, so it is not said. */
const USE_LIMIT = 2000;

export function AppsUse({ navigate, client = api, notify = (t, o) => { toast(t, o); } }: PageProps & { client?: UseApi; notify?: Notify }) {
  const data = useLoad(async () => {
    const [apps, grants, space, calls] = await Promise.all([
      client.apps(), client.grants(), client.appsStorage().catch(() => null),
      client.activity({ q: "capability.call", since: Date.now() - USE_WINDOW_DAYS * 86_400_000, limit: USE_LIMIT }).catch(() => null),
    ]);
    return { apps, grants, space, calls };
  }, [appsSignal.value]);
  const act = useAction();
  const { kept, revoke, undo } = useTouchRevoke({ client, notify, act, grants: data.data?.grants as Grant[] | undefined, reload: data.reload });
  const [by, setBy] = useState<"app" | "permission">("app");
  const [sort, setSort] = useState<SortBy>("space");
  const d = data.data;
  if (!d) return (
    <><SectionHead title="Apps" sub="What each app may use, and the space it takes on this computer." />
      <SettingGroup id="apps-use">{data.error ? <ErrorState error={data.error} cause={data.cause} onRetry={data.reload} title="Mini cannot list your apps" safe="Nothing your apps may use was changed." /> : <Loading rows={5} />}</SettingGroup></>
  );

  const use = d.calls ? useByApp(d.calls, Date.now()) : () => undefined;
  const readUse = !!d.calls && d.calls.length < USE_LIMIT;
  const enabled = new Map(d.apps.map((a) => [a.id, a.enabled]));
  const rows = appUses(acrossAppsOf(d.apps).map((a) => ({ ...a, enabled: enabled.get(a.id) !== false })), d.grants, d.space, use);
  const most = Math.max(1, ...rows.map((a) => a.total ?? 0));
  const row = { readUse, busy: act.busy, onRevoke: (cap: string, h: Holder) => void revoke(cap, h) };
  return (
    <>
      <SectionHead title="Apps" sub="What each app may use, and the space it takes on this computer." />
      {d.space && rows.length > 0 && <Space rows={rows} space={d.space} />}
      {kept.length > 0 && <SettingGroup id="apps-put-back"><PutBacks kept={kept} onUndo={(x) => void undo(x)} /></SettingGroup>}
      <SettingGroup id="apps-use" title="What they may use" sub="Mini records what agents do through an app, not what the app does by itself.">
        <div class="au-bar">
          <Segmented<"app" | "permission"> label="List" value={by} onChange={setBy} items={[{ value: "app", label: "By app" }, { value: "permission", label: "By permission" }]} />
          {by === "app" && rows.length > 1 && <Select<SortBy> ariaLabel="Order" width={220} value={sort} onChange={setSort} options={SORTS.filter((s) => s.value !== "space" || d.space)} />}
        </div>
        {!d.space && <div class="su au-none">Mini could not measure the space. What each app may use is shown.</div>}
        <ErrorNote error={act.error} />
        {!rows.length ? <div class="set-only">No apps are installed here.</div> : by === "app" ? (
          <LongList key="app" rows={sortApps(rows, d.space ? sort : sort === "space" ? "name" : sort)} idOf={(a) => a.id} words={(a) => `${a.name} ${a.reaches.map((r) => r.tile.name).join(" ")}`} noun={["app", "apps"]}
            filters={[{ id: "sensitive", label: "Sensitive access", keep: (a) => a.reaches.some((r) => r.tile.amber) }, { id: "off", label: "Turned off", keep: (a) => !a.enabled }]}>
            {(a) => <AppLine a={a} most={most} {...row} onOpen={() => navigate("library", { appId: a.id })} />}
          </LongList>
        ) : (
          <LongList key="permission" rows={permissionUses(rows)} idOf={(p) => p.tile.id} words={(p) => `${p.tile.name} ${p.tile.info.sentence} ${p.holders.map((h) => h.holder.name).join(" ")}`} noun={["permission", "permissions"]}
            filters={[{ id: "sensitive", label: "Sensitive", keep: (p) => p.tile.amber }]}>
            {(p) => <PermissionLine p={p} {...row} onOpen={(appId) => navigate("library", { appId })} />}
          </LongList>
        )}
      </SettingGroup>
    </>
  );
}

/** All the space, by what it is. */
function Space({ rows, space }: { rows: readonly AppUse[]; space: Parameters<typeof spaceTotals>[1] }) {
  const { total, parts } = spaceTotals(rows, space);
  const [figure, unit] = bigSize(total);
  return (
    <SettingGroup id="apps-space">
      <div class="au-space">
        <div class="au-total"><span class="au-figure">{figure}</span> <span class="au-unit">{unit}</span><span class="muted">{`used by ${rows.length === 1 ? "your app" : `your ${rows.length} apps`}`}</span></div>
        <div aria-hidden="true"><SegBar height={10} parts={parts.map((p) => [p.bytes, PART_COLOR[p.id]])} /></div>
        <dl class="au-parts">
          {parts.map((p) => <div key={p.id}><dt><i style={{ background: PART_COLOR[p.id] }} aria-hidden="true" />{p.label}{p.note && <span class="muted">{p.note}</span>}</dt><dd>{bytes(p.bytes)}</dd></div>)}
        </dl>
        <p class="muted au-note">
          What an app saved counts in every workspace. Your own files, what web pages keep and what a portal keeps are not counted.
          {space.removed.bytes > 0 && " An app you removed and kept the data of finds it again when you install it."}
        </p>
      </div>
    </SettingGroup>
  );
}

interface RowDo { readUse: boolean; busy: boolean; onRevoke: (cap: string, h: Holder) => void }

function AppLine({ a, most, onOpen, ...todo }: { a: AppUse; most: number; onOpen: () => void } & RowDo) {
  const foot = [todo.readUse ? unusedLine(a.reaches.map((r) => r.use)) : "", automaticLine(a)].filter(Boolean).join(" ");
  return (
    <details class="au-row" data-app={a.id}>
      <summary>
        <AppIcon appId={a.id} name={a.name} size={28} />
        <span class="au-tx"><span class="au-t">{a.name}</span><span class="au-s">{reachLine(a)}</span></span>
        {a.total !== undefined && <span class="au-size"><span>{bytes(a.total)}</span><span class="au-meter" aria-hidden="true"><i style={{ width: `${Math.max(2, (a.total / most) * 100)}%` }} /></span></span>}
        <Icon name="down" size={14} />
      </summary>
      <div class="au-in">
        <h4>May use</h4>
        {a.reaches.length > 0 ? <ul>{a.reaches.map((r) => <ReachLine key={r.tile.id} cap={r.tile.id} capName={r.tile.name} holder={r.holder} use={r.use} lead={<span class="au-i" data-amber={r.tile.amber ? "" : undefined}><Icon name={r.tile.icon} size={14} /></span>} title={r.tile.name} sub={`${hereWords(r.tile.info.sentence).replace(/[.\s]+$/, "")}.`} {...todo} />)}</ul>
          : <p class="au-s">Nothing outside itself.</p>}
        {foot && <p class="au-s">{foot}</p>}
        {!!a.parts?.length && <><h4>Space</h4><dl class="au-parts">{a.parts.map((p) => <div key={p.id}><dt><i style={{ background: PART_COLOR[p.id] }} aria-hidden="true" />{p.label}{p.note && <span class="muted">{p.note}</span>}</dt><dd>{bytes(p.bytes)}</dd></div>)}</dl></>}
        <div class="au-end"><Button size="sm" onClick={onOpen} label={`Open ${a.name} in the Library`}>Open in the Library</Button><span class="au-s">Turn it off, change what it may use, or remove it with its data.</span></div>
      </div>
    </details>
  );
}

function PermissionLine({ p, onOpen, ...todo }: { p: PermissionUse; onOpen: (appId: string) => void } & RowDo) {
  return (
    <details class="au-row" data-cap={p.tile.id}>
      <summary>
        <span class="au-i au-i-lg" data-amber={p.tile.amber ? "" : undefined}><Icon name={p.tile.icon} size={16} /></span>
        <span class="au-tx"><span class="au-t">{p.tile.name}{p.tile.amber && <Pill kind="warn">Sensitive</Pill>}</span><span class="au-s">{holdersText(p.holders.map((h) => h.holder.name))}</span></span>
        <span class="au-count muted">{p.holders.length === 1 ? "1 app" : `${p.holders.length} apps`}</span>
        <Icon name="down" size={14} />
      </summary>
      <div class="au-in">
        <ul>{p.holders.map(({ holder, use }) => <ReachLine key={holder.appId} cap={p.tile.id} capName={p.tile.name} holder={holder} use={use} lead={<AppIcon appId={holder.appId} name={holder.name} size={22} />} title={holder.name} onOpen={() => onOpen(holder.appId)} {...todo} />)}</ul>
        {todo.readUse && <p class="au-s">{unusedLine(p.holders.map((h) => h.use))}</p>}
      </div>
    </details>
  );
}

/** One access of one app: how it was given, when an agent last used it, and Revoke where Mini can put it back too. */
function ReachLine({ cap, capName, holder, use, lead, title, sub, busy, onRevoke, onOpen }: { cap: string; capName: string; holder: Holder; use?: CapUse; lead: ComponentChildren; title: string; sub?: string; onOpen?: () => void } & Pick<RowDo, "busy" | "onRevoke">) {
  return (
    <li>
      {lead}
      <span class="au-tx"><span class="au-t">{title}</span>{sub && <span class="au-s">{sub}</span>}<span class="au-s">{[holdText(holder), usedLine(use)].filter(Boolean).join(" ")}</span></span>
      {holderUndoable(holder) ? <Button size="sm" disabled={busy} onClick={() => onRevoke(cap, holder)} label={`Revoke ${capName} for ${holder.name}`}>Revoke</Button>
        : onOpen && <Button size="sm" onClick={onOpen} label={`Open ${holder.name} in the Library`}>Open</Button>}
    </li>
  );
}

