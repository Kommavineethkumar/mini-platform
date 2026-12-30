// How much Spending puts in one place. Storage takes 1 MB for a value, 4 MB and 500 keys for one write, where what is there now is
// sent along to be compared. In a file of their own, so that a test can put small ones in their place. Pure.

/** The most entries one month holds. With many words they take more than one stored value (parts.ts). */
export const MONTH_MAX = 2500;
/** What one stored value of a month is filled to: a write has it as it was and as it is now, of both months when an entry moves, with the trash. */
export const PART_BYTES = 640_000;
/** What the months of one write may take: they are sent as they were and as they are now, with the trash. */
export const STEP_BYTES = 1_300_000;
/** The same for an import: what is there now, both ways, and what is added. */
export const IMPORT_STEP = 2_400_000;
/** The most characters of a file that is written: a script has 64 MB for all it holds, and the answer is made of the file once more. */
export const FILE_BYTES = 12_000_000;
/** What one step of a large delete takes out: it is kept in one value. */
export const BIN_BYTES = 900_000;
/** How many deletes can be taken back, several at once counting as one, and the room they have together, well under the 1 MB of a stored value. */
export const TRASH_MAX = 100, TRASH_BYTES = 640_000;
/** How many deletes too large for that are kept, and for how long any of them. */
export const BINS_MAX = 10, TRASH_MS = 7 * 86_400_000;
