import { useEffect, useState } from "preact/hooks";
import { Dot } from "@mini/kit";
import type { Context } from "@mini/sdk";
import * as api from "./portal";
import { mini } from "./host";
import { seesAdminGroup } from "./perms";
import { approvalsText, pendingCount } from "./session";
import { bare, isLocalContext } from "./util";

/** The topbar island: pending approvals for admins, the org name for everyone else. Polls every 60 s while visible. */
export function IslandView({ ctx }: { ctx: Context }) {
  const [text, setText] = useState("Portal");
  const [n, setN] = useState(0);
  useEffect(() => {
    if (isLocalContext(ctx) || !ctx.account) { setText("Portal"); setN(0); return; }
    let live = true;
    let visible = document.visibilityState !== "hidden";
    api.setAccount(ctx.account);
    const load = async () => {
      try {
        const me = await api.me();
        const org = me.orgs.find((o) => bare(o.id) === bare(ctx.org)) ?? me.orgs[0];
        if (!org || !live) return;
        if (!seesAdminGroup(String(org.role))) { setText(org.name); setN(0); return; }
        const c = await pendingCount(bare(org.id));
        const total = c.agent + c.listings;
        if (!live) return;
        setN(total);
        setText(total > 0 ? approvalsText(total) : `${org.name} portal`);
        if (total > 0) mini.ui.island("admin", approvalsText(total)); else mini.ui.island("idle", "");
      } catch { /* the island stays as it was */ }
    };
    void load();
    const t = setInterval(() => { if (visible) void load(); }, 60_000);
    const onFocus = () => { visible = true; void load(); };
    window.addEventListener("focus", onFocus);
    const off = mini.on("visibility", (v) => { visible = v; if (v) void load(); });
    return () => { live = false; clearInterval(t); window.removeEventListener("focus", onFocus); off(); };
  }, [ctx.account, ctx.org]);
  return (
    <button type="button" onClick={() => mini.ui.openView({ view: "main", params: { section: n > 0 ? "approvals" : "home" } })} aria-label={text}
      style={{ display: "flex", alignItems: "center", gap: 8, height: "100%", width: "100%", border: 0, background: "transparent", fontSize: 12.5, fontWeight: 600, padding: "0 10px" }}>
      {n > 0 && <Dot color="var(--agent)" />}{text}
    </button>
  );
}
