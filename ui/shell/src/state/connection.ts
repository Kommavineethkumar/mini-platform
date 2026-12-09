import { signal } from "@preact/signals";

/** Whether the shell's live event connection to the host is up (store.ts sets it; pages read it). Its own file so a page hook can read it without loading the whole store. */
export const connection = signal<"online" | "reconnecting">("online");
