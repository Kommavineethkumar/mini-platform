// Tiny bus between the frame layer and AppFrame: "your iframe moved", so the frame re-pushes its `rect`
// (native pages follow it) without every frame listening to window events itself or re-querying layout.
export interface PlacedInfo {
  left: number;
  top: number;
  right: number;
  bottom: number;
  radiusCss?: string;
}

const listeners = new Map<string, Set<(info?: PlacedInfo) => void>>();

export function onPlaced(itemId: string, cb: (info?: PlacedInfo) => void): () => void {
  let set = listeners.get(itemId);
  if (!set) { set = new Set(); listeners.set(itemId, set); }
  set.add(cb);
  return () => { set.delete(cb); if (!set.size) listeners.delete(itemId); };
}

export function notifyPlaced(itemId: string, info?: PlacedInfo) {
  const set = listeners.get(itemId);
  if (set) for (const cb of set) { try { cb(info); } catch (e) { console.error("[mini] frame placement listener failed", e); } }
}
