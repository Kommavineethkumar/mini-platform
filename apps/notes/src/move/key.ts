// What the format bar and the editor's More menu need of "Move words to another note" (labs), without its code.
export const MOVE_KEY = "Mod+Shift+J";
/** The button for another bar to hold. `can`: something of `from`..`to` can go. `go`: ask where. */
export interface MoveButton { can: (text: string, from: number, to: number) => boolean; go: () => void }
