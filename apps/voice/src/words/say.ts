/** Says what was done, with a way back when there is one. */
export type Say = (text: string, undo?: () => Promise<unknown>) => void;
export const FAILED = "That could not be saved. Try again.";
