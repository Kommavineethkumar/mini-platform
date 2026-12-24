/** The last part of a full path on this computer, whichever way its slashes lean. */
export const fileName = (full: string): string => full.split(/[\\/]/).pop() || full;
