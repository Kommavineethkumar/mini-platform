// A misspelled icon name used to draw a plain box and nobody was told. `tsc` (the package's typecheck) is what runs these checks.
import { expect, test } from "vitest";
import { Button, Icon, MenuItem, Tile } from "./components";
import { ICONS, type IconName } from "./icons";
import { ListRow } from "./parts/listRow";

const said: string = JSON.parse('"globe"');
const on = Boolean(said);

test("a written icon name must be in the set; one that is only known while running is let through", () => {
  const right = [
    <Icon name="globe" />, <Icon name={said} />, <Button icon={on ? "plus" : "check"}>Add</Button>, <Button>No icon</Button>,
    <MenuItem icon={on ? "x" : undefined} />, <Tile icon={said} />, <ListRow title="Row" icon="note" />,
  ];
  const wrong = [
    // @ts-expect-error the set has "cal"
    <Icon name="calendar" />,
    // @ts-expect-error one arm is wrong
    <Button icon={on ? "plus" : "share"}>Add</Button>,
    // @ts-expect-error the set has no "undo"
    <MenuItem icon="undo" />,
    // @ts-expect-error the same for a row
    <ListRow title="Row" icon="calendar" />,
  ];
  // @ts-expect-error a name on its own is checked too
  const name: IconName = "sparkle";
  expect([right.length, wrong.length, name in ICONS]).toEqual([7, 4, false]);
});
