// The account menu (PM4): personal or an organisation, the account and organisation settings, the environment and signing
// out. The sidebar's account button opens it, and so do the theme frames' account controls (frames/actions.tsx), which cannot
// import Sidebar.tsx: it reaches Panes, which imports the frame registry.
// One order for every menu (docs/dev/SIMPLE_FIRST.md): what to switch to, the first few organisations then More…, the
// settings and the environment, and Sign out last. Rows that wait stay one press away, shown in place in the same pop-up.
import { useState } from "preact/hooks";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { askConfirm, contexts, openCore, signOut, switchContext, toast } from "../../state/store";
import { current, currentLink, environments, environmentsAvailable, linkLabel } from "../../state/environments";
import { EnvironmentList } from "../EnvironmentMenu";
import { THIS_DEVICE } from "../../state/thisDevice";
import { MORE_LABEL, useMoreFold } from "../menuFold";
import { useRevealFocus } from "./revealFocus";
import { MenuRoom } from "./MenuRoom";

/** How many organisations the menu shows before More…. */
export const ORG_ROWS = 3;

/** `down`: the menu hangs below y (a control near the window's top); by default it rises from y, the sidebar's bottom account button. */
export function AccountMenu({ x, y, down, onClose }: { x: number; y: number; down?: boolean; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  const name = t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "you";
  const personal = !act?.account;
  const firstLocal = t?.local[0];
  const [allOrgs, showAllOrgs] = useMoreFold();
  const [envOpen, setEnvOpen] = useState(false);
  const keepPlace = useRevealFocus();
  const orgs = t?.accounts.flatMap((a) => a.orgs.map((o) => ({ a, o, on: act?.org === o.id && act?.account === a.id }))) ?? [];
  // A More… row in place of one organisation saves nothing (menuFold.ts): it only folds when two or more would wait. The open
  // organisation always shows.
  const fold = !allOrgs && orgs.length - ORG_ROWS > 1;
  const onAt = orgs.findIndex((r) => r.on);
  const shown = !fold ? orgs : orgs.filter((r, i) => i < ORG_ROWS - 1 || (onAt < ORG_ROWS ? i === ORG_ROWS - 1 : r.on));
  const env = current.value;
  const link = currentLink.value;
  return (
    <Popover x={x} y={y} width={290} up={!down} onClose={onClose} label="Account and organisation">
      <div class="sb-mh">{t?.accounts.length ? `Signed in as ${name}` : THIS_DEVICE}</div>
      {/* Personal is a choice only when there is an organisation to choose instead. */}
      {orgs.length > 0 && <MenuItem icon="user" check={personal} sub="Your own workspaces" onClick={() => { onClose(); if (!personal && firstLocal) void switchContext({ workspace: firstLocal.id }); }}>Personal</MenuItem>}
      <MenuRoom shows={allOrgs}>{shown.map(({ a, o, on }) => (
        <MenuItem key={`${a.id}${o.id}`} icon="org" check={on} sub={`${o.role} · ${o.workspaces.length} workspace${o.workspaces.length === 1 ? "" : "s"}`}
          onClick={() => { onClose(); const w = o.workspaces[0]; if (w) void switchContext({ account: a.id, org: o.id, workspace: w.id }); else toast("That organisation has no workspaces yet."); }}>{o.name}</MenuItem>
      ))}
      {fold && <MenuItem icon="more" sub={`${orgs.length - shown.length} more organisations`} onClick={() => { keepPlace(); showAllOrgs(); }}>{MORE_LABEL}</MenuItem>}</MenuRoom>
      {orgs.length > 0 && <MenuSep />}
      {/* One row for what "Join an organisation…" and "Account settings" both opened. */}
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("settings", "accounts"); }}>Account and organisations…</MenuItem>
      <MenuRoom shows={envOpen}>{environmentsAvailable.value && (envOpen
        ? <EnvironmentList onClose={onClose} sep={!!t?.accounts.length} />
        : <MenuItem icon={env.kind === "local" ? "laptop" : "server"} sub={env.kind === "local" ? undefined : linkLabel(link)} onClick={() => { keepPlace(); setEnvOpen(true); }}>{env.kind === "local" && !environments.value.some((e) => e.kind === "remote") ? "Open Mini on another computer…" : `Computer: ${env.name}…`}</MenuItem>)}</MenuRoom>
      {!!t?.accounts.length && !envOpen && <MenuSep />}
      {t?.accounts.map((a) => (
        <MenuItem key={a.id} icon="logout" onClick={() => { onClose(); askConfirm({ title: "Sign out?", body: `This removes ${a.user.email} and its organisations from this computer. Their cached data and org-scoped apps are removed too. Personal workspaces stay.`, confirm: "Sign out", danger: true, run: () => signOut(a.id) }); }}>
          Sign out{(t.accounts.length > 1 ? ` of ${a.user.email}` : "")}
        </MenuItem>
      ))}
    </Popover>
  );
}
