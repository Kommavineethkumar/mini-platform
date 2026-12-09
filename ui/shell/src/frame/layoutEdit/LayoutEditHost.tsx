// Always loaded and tiny: mounts the editor's components (Editor.tsx, a separate chunk) while edit mode is on, and the pointing overlay
// (PointOverlay.tsx, its own chunk) while "Change it by pointing" is on.
import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { phase } from "../../state/layoutEdit";
import { labPoint } from "../../state/labs";
import { pointPhase, stopPointing } from "./point";
import { installPointGesture } from "./pointGesture";
import { isRuntimeWindow } from "../../state/store";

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
  return <>{on && Comp ? <Comp /> : null}<PointHost /></>;
}

let pointLoaded: ComponentType | null = null;
let pointLoading: Promise<ComponentType> | null = null;
export function loadPointOverlay(): Promise<ComponentType> {
  pointLoading ??= import("./PointOverlay").then((m) => (pointLoaded = m.default));
  return pointLoading;
}

/** "Change it by pointing" (labs.point): nothing at all while the lab is off (⌘, opens Settings as always); pointing ends when the lab goes off or the layout editor opens. */
export function PointHost() {
  const lab = labPoint.value;
  const editing = phase.value !== "off";
  const on = lab && !editing && pointPhase.value !== "off";
  const [Comp, setComp] = useState<ComponentType | null>(() => pointLoaded);
  useEffect(() => { if ((!lab || editing) && pointPhase.peek() !== "off") stopPointing(); }, [lab, editing]);
  // The gesture (⌘, over a part, a two-finger long press): listened for only while the lab is on, in the main window.
  useEffect(() => (lab && !isRuntimeWindow ? installPointGesture() : undefined), [lab]);
  useEffect(() => {
    if (!on || Comp) return;
    let live = true;
    void loadPointOverlay().then((c) => { if (live) setComp(() => c); }).catch((e) => console.error("[mini] could not load pointing", e));
    return () => { live = false; };
  }, [on]);
  return on && Comp ? <Comp /> : null;
}
