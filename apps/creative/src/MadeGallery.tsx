// Session templates (Labs; saved.ts): the gallery with the "Made here" shelf, the templates people in this workspace saved
// from their own sessions. It opens the workspace's templates room only while the gallery is open.
import { useMemo, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { ME, useRoom } from "./rooms";
import { madeTemplates, TEMPLATES_ROOM, validSaved, type MadeTemplate, type SavedTemplate } from "./saved";
import { TemplateGallery } from "./TemplateGallery";
import type { SessionTemplate, TemplateChoice } from "./templates";

export function MadeGallery(props: {
  templates: readonly SessionTemplate[]; now: number; busy: boolean; blocked: string | null; failed: string | null;
  onStart: (c: TemplateChoice) => void; onClose: () => void;
}) {
  const { room } = useRoom<SavedTemplate>(TEMPLATES_ROOM, validSaved);
  const rs = useCollabRoom<SavedTemplate, unknown>(room);
  const made = useMemo(() => madeTemplates(rs.entries), [rs.entries]);
  const meId = room?.scope.self?.id ?? ME.id;
  // A removed template can be put back from the line that says it was removed, until the gallery closes.
  const [removed, setRemoved] = useState<{ id: string; value: SavedTemplate } | null>(null);
  const remove = (t: MadeTemplate) => {
    const entry = room?.get(t.id);
    if (!room || room.readOnly || !entry) return;
    setRemoved({ id: t.id, value: entry.value });
    room.remove(t.id).catch(() => setRemoved(null));
  };
  const undo = () => {
    if (!room || !removed) return;
    const back = removed;
    setRemoved(null);
    room.update(back.id, back.value).catch(() => setRemoved(back));
  };
  return (
    <TemplateGallery {...props} made={made} meId={meId} removed={removed?.value.name ?? null}
      onRemove={room && !room.readOnly ? remove : undefined} onUndoRemove={undo} />
  );
}
