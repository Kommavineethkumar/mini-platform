// Always loaded and tiny: mounts the editor's components (Editor.tsx, a separate chunk) while edit mode is on.
import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { phase } from "../../state/layoutEdit";

let loaded: ComponentType | null = null;
let loading: Promise<ComponentType> | null = null;
export function loadEditor(): Promise<ComponentType> {
  loading ??= import("./Editor").then((m) => (loaded = m.default));
  return loading;
}

export function LayoutEditHost() {
  const on = phase.value !== "off";
  const [Comp, setComp] = useState<ComponentType | null>(() => loaded);
  useEffect(() => {
    if (!on || Comp) return;
    let live = true;
    void loadEditor().then((c) => { if (live) setComp(() => c); }).catch((e) => console.error("[mini] could not load the layout editor", e));
    return () => { live = false; };
  }, [on]);
  return on && Comp ? <Comp /> : null;
}
