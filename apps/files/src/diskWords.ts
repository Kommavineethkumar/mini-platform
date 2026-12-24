// What the computer says when a disk or a folder refuses, in words a person can act on.
const FULL = /no space left|not enough space|disk quota|os error (?:28|39|112|122)\b/i, SHUT = /read-only file system|permission denied|access is denied|os error (?:5|13|30)\b/i;

export const diskWords = (message: string): string =>
  FULL.test(message) ? "There is no space left on the disk." : SHUT.test(message) ? "This folder can’t be changed." : message;
