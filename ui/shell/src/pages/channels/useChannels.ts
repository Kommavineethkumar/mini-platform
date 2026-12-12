import { useEffect } from "preact/hooks";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { useLoad } from "../common/hooks";

/** The host's channels, loaded once and again whenever the host says `channels.changed`. */
export function useChannels() {
  const load = useLoad(() => api.channels(), []);
  useEffect(() => {
    const tap = (ev: { type?: string }) => {
      if (ev.type === "channels.changed") void load.reload();
    };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, [load.reload]);
  return load;
}
