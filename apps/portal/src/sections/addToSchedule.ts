// The press behind "Add to Schedule" on a project's dates (projectDates.ts).
import type { EventRequest } from "../projectDates";
import { useSendOut } from "./sendOut";

export function useAddToSchedule(): (request: EventRequest | null) => Promise<void> {
  const send = useSendOut();
  return (request) => send("event", () => request);
}
