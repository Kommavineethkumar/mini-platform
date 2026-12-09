// The account menu (PM4): personal or an organisation, joining one, account settings and signing out. The sidebar's account
// button opens it, and so do the theme frames' account controls (frames/actions.tsx), which cannot import Sidebar.tsx: it
// reaches Panes, which imports the frame registry.
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import { askConfirm, contexts, openCore, signOut, switchContext, toast } from "../../state/store";

/** `down`: the menu hangs below y (a control near the window's top); by default it rises from y, the sidebar's bottom account button. */
export function AccountMenu({ x, y, down, onClose }: { x: number; y: number; down?: boolean; onClose: () => void }) {
  const t = contexts.value;
  const act = t?.active;
  const name = t?.accounts[0]?.user.name ?? t?.accounts[0]?.user.email ?? "you";
  const personal = !act?.account;
  const firstLocal = t?.local[0];
  return (
    <Popover x={x} y={y} width={290} up={!down} onClose={onClose} label="Account and organisation">
      <div class="sb-mh">{t?.accounts.length ? `Signed in as ${name}` : "This Mac"}</div>
      <MenuItem icon="user" check={personal} sub="Your own workspaces" onClick={() => { onClose(); if (!personal && firstLocal) void switchContext({ workspace: firstLocal.id }); }}>Personal</MenuItem>
      {t?.accounts.flatMap((a) => a.orgs.map((o) => (
        <MenuItem key={`${a.id}${o.id}`} icon="org" check={act?.org === o.id && act?.account === a.id} sub={`${o.role} · ${o.workspaces.length} workspace${o.workspaces.length === 1 ? "" : "s"}`}
          onClick={() => { onClose(); const w = o.workspaces[0]; if (w) void switchContext({ account: a.id, org: o.id, workspace: w.id }); else toast("That organisation has no workspaces yet."); }}>{o.name}</MenuItem>
      )))}
      <MenuSep />
      <MenuItem icon="plus" onClick={() => { onClose(); openCore("settings", "accounts"); }}>Join an organisation…</MenuItem>
      <MenuItem icon="gear" onClick={() => { onClose(); openCore("settings", "accounts"); }}>Account settings</MenuItem>
      {t?.accounts.map((a) => (
        <MenuItem key={a.id} icon="logout" onClick={() => { onClose(); askConfirm({ title: "Sign out?", body: `This removes ${a.user.email} and its organisations from this Mac. Their cached data and org-scoped apps are removed too. Local workspaces stay.`, confirm: "Sign out", danger: true, run: () => signOut(a.id) }); }}>
          Sign out{(t.accounts.length > 1 ? ` of ${a.user.email}` : "")}
        </MenuItem>
      ))}
    </Popover>
  );
}
