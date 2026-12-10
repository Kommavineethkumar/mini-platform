import { ACTION_DID, parseActionDid } from "@mini/types/actionDid";

/**
 * Recipes by doing (labs; CONTRACT § 5, "Actions done in an app's own screen"): say that the person just ran one of this app's
 * own declared actions from the app's own screen, so a recipe being recorded can keep it as a step.
 */
export interface MiniActionDid {
  /**
   * Call it after the person's own press in your screen did what one of your declared actions does (a "Create" button that
   * makes a note, a "Start" that starts a session), with that action's id and the same input you would pass to `invoke`:
   * `mini.actions.did("notes.create.v1", { text })`. Only the id and the input go to the shell; it runs nothing. The shell
   * keeps it only while the person is recording a recipe (the Recipes by doing lab), only from this app's own visible frame,
   * only for an action this app declares, and only when the input passes that action's schema; otherwise it is dropped.
   * Returns whether the message was sent (false before `ready()` or for an id or input that is not plain JSON data).
   */
  did(action: string, input?: Record<string, unknown>): boolean;
}

/** `post` sends one message to the shell and says whether it could (false before the handshake). */
export function makeActionDid(post: (type: string, payload: Record<string, unknown>) => boolean): MiniActionDid {
  return {
    did(action, input) {
      const m = parseActionDid({ action, input: input ?? {} });
      return m ? post(ACTION_DID, { action: m.action, input: m.input }) : false;
    },
  };
}
