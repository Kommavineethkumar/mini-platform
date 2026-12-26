import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./room.html?raw";

const plan = `APP: Room planner - A room drawn to scale, to see where the furniture fits before you move it.
FOR: Anyone who moves house, buys a large piece of furniture or wants to try a room another way.
VIEWS:
- Plan: the room from above with its doors and windows, the furniture to drag, the free floor, and what does not fit
- Compare: every layout of the room side by side, with its free floor and what to look at
- Rooms: every saved room, to open, change or remove, and a new one
STYLE: ${STYLES.room}
FEATURES:
- Add a bed, sofa, table, chair, wardrobe, desk, shelf, rug or a piece of your own, with its real size
- Drag a piece, or move it with the arrow keys; turn it by a quarter; change its name and size; copy or remove it
- Put doors and windows on the walls, and choose which way a door opens
- Keep several layouts of a room and compare them
- Undo every change
- Measure in metres or in feet and inches
RULES:
- Everything is kept in centimetres and moves in steps of 5 cm, or 25 cm with Shift; a piece stops at the wall
- It says in words when two pieces overlap, when one does not fit, when one stops a door from opening, and when a wardrobe or shelf stands in front of a window
- Things may stand on a rug, and a chair may go under a table or desk
- Free floor is the floor of the room less what the furniture covers; rugs do not count, and an overlap counts once
- A room is 1 to 30 metres each way; a piece is 10 cm to 10 metres
STATES:
- Plan: with no room, a button to make one; with an empty room, a line on what to add first
- Rooms: with none, a line and the button for a new one
MINI: rooms, chosen, unit and view are kept with save(). The widget (the free floor of the room) is saved with save("widget") only when the person changes something, in keep().
DONE WHEN:
1. Choose the sofa and press the right arrow: it moves 5 cm, and the distance to the wall changes
2. Drag the desk onto the sofa: a line says that they overlap; press Undo, and the line is gone
3. Press "Try another layout", move a piece and open Compare: both layouts show, each with its free floor
4. Close the app and open it again: the rooms and layouts are unchanged`;

export default {
  id: "room",
  name: "Room planner",
  description: "A room drawn to scale, to see where the furniture fits before you move it",
  icon: "bed",
  html,
  plan,
} satisfies ReadyPage;
