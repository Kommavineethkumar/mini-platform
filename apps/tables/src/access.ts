// While Tables may not reach the workspace folder: the person took it back on the map of what apps can touch (`mini.on("access")`),
// or the host refused for want of a grant. The tables on screen stay, nothing is asked of the folder, and one line says so. It
// never asks for access and never changes it; allowing it again is the person's own press on Tables' page in the Library.
import { capBack, capLost, FolderGateBase, hhmm, libraryTargetFor, refusedAccess, whenWords, type Taken } from "@mini/sdk/access-taken";

export { capBack, capLost, refusedAccess };

export class Gate extends FolderGateBase<string | undefined> {
  /** Which word a call was sent under, so an answer from before the person's word cannot undo it. */
  get seq(): number { return this.wordSeq; }
  refused(seq: number): void { this.markRefused(seq); }
  moved(): void { this.notify(); }
  protected override onWordBack(had: boolean): void { if (had) this.notify(); }
  protected override onLookOpened(): void { this.notify(); }
}

export function takenWords(t: Taken<unknown>, open: boolean, unsaved: number, now = Date.now()): { title: string; body: string } {
  const stopped = t.by === "word" ? `You took this back ${whenWords(t.at, now)}.` : "Mini did not allow it.";
  const stays = !open ? "" : unsaved ? " The table stays here with your changes. They can be saved once access comes back." : " The table open now stays here.";
  const looked = t.lookedAt ? ` Tables looked again at ${hhmm(t.lookedAt)}.` : "";
  return { title: "Tables can't reach this workspace's folder.", body: `${stopped}${stays}${looked} You can allow it on Tables' page in the Library.` };
}
export const libraryPage = () => libraryTargetFor("dev.mini.tables");
