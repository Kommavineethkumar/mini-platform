import { useEffect, useState } from "preact/hooks";
import { KV } from "../core/types";
import { mini } from "../mini";
import { refreshTabs, tabs } from "../state";
import { TabList } from "./TabList";

export function Sidebar() {
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    let visible = true;
    const off = mini.on("visibility", (v: boolean) => { visible = v; });
    const tick = async () => {
      if (!visible) return;
      try {
        await refreshTabs();
        const f = await mini.kv.get<{ tabId?: string | null; at: number }>(KV.focus);
        setSelected((f && Date.now() - f.at < 60_000 ? f.tabId : null) ?? tabs.value.activeId);
        await mini.kv.set(KV.sidebarAlive, Date.now());
      } catch { /* retry */ }
    };
    const t = setInterval(tick, 1200);
    void tick();
    return () => { clearInterval(t); off(); };
  }, []);
  return <TabList selectedId={selected ?? tabs.value.activeId} />;
}
