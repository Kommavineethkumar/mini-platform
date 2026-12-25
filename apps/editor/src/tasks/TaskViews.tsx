// The code of a task (Labs, `labsTask`): whichever of its views is open over the text. Loaded with the switch.
import type { TaskDesk } from "./desk";
import { TaskCard } from "./TaskCard";
import { useSnap } from "./TaskChip";
import { TaskPicker } from "./TaskPicker";
import { TaskPlaces } from "./TaskPlaces";

export function TaskViews({ desk }: { desk: TaskDesk }) {
  const { panel } = useSnap(desk);
  return <>
    {panel?.kind === "pick" && <TaskPicker desk={desk} />}
    {panel?.kind === "list" && <TaskPlaces key={panel.task.id} desk={desk} task={panel.task} />}
    <TaskCard desk={desk} />
  </>;
}
