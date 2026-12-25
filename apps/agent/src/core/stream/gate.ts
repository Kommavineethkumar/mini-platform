// Labs: Stream (app setting `labsStream`, off by default; Settings › Labs). Read like `labsStain`: only `true` turns it on.

/** Whether the Stream lab is on in the Agent's saved settings. */
export const streamOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.labsStream === true;

/** The one line the Stream view shows while the lab is off. */
export const STREAM_OFF = "Stream is off. You can turn it on in Settings › Advanced › Labs › Notes as one timeline.";
