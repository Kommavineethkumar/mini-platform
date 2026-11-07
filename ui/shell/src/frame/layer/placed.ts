// Tiny bus between the frame layer and AppFrame: "your iframe moved", so the frame re-pushes its `rect`
// (native pages follow it) without every frame listening to window events itself.
const listeners = new Map<string, Set<() => void>>();

export function onPlaced(itemId: string, cb: () => void): () => void {
  let set = listeners.get(itemId);
  if (!set) listeners.set(itemId, (set = new Set()));
  set.add(cb);
  return () => { set!.delete(cb); if (!set!.size) listeners.delete(itemId); };
}

export function notifyPlaced(itemId: string) {
  const set = listeners.get(itemId);
  if (set) for (const cb of set) { try { cb(); } catch (e) { console.error("[mini] frame placement listener failed", e); } }
}
