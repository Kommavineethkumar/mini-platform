// The themes Terminal comes with beside the four it always had (theme.ts). Names and palettes are Mini's own. Each reads on its
// ground: themes.test.ts holds every one to the checks the editor makes. Colours in the order of COLOR_KEYS.
import { COLOR_KEYS, type Colors, type Theme } from "./model";

const ROWS: readonly (readonly [id: string, name: string, colors: string])[] = [
  ["harbour", "Harbour", "071a27 dbe7ed f5b75b 1c4159 2e3a42 f4918e 64c897 d9a850 6bb9f8 bd9ff2 30c8cf bdc5cc 75828c febab6 8ce4b6 f3c679 a3d4fe d6c2fe 6be3ea f1f6f9"],
  ["ember", "Ember", "1a120e eee3d7 ff8a3f 4c3024 37312f f2897c 93ba5c da9e3f 47b7f1 e887b6 04c5b5 c7c3c1 857f7c feb0a6 b1d682 f4bc6c 85d2ff fea9d1 5de0d1 f7f4f4"],
  ["moss", "Moss", "121c14 e2e7d7 aadf5b 29412e 353b36 f19485 89c37c c8b055 58beec da96d4 51c9ad c1c6c1 7b837c ffbaae aadf9e e3cd7d 8dd9fe f5b5ee 7ee4ca f3f6f4"],
  ["damson", "Damson", "1d0f27 ebe5f1 fa8ecd 4a3363 3a3141 fc8999 5ccb89 daa932 8bafff de91e2 11c8d8 c8c1cd 867c8e ffbdc4 89eaad f7ca69 bbd1ff fbb4ff 52e9f8 f7f3fa"],
  ["graphite", "Graphite", "1d1e20 e0e1e4 e0e1e4 3f4349 3c3f43 dd9e9d 94be94 c7ae7a 8db5e0 c0a4d5 75bfc8 c2c4c7 7d8085 fac0bf b6ddb6 e5ce9f b0d5fc dfc5f3 9cdee6 f4f5f7"],
  ["lagoon", "Lagoon", "002123 ddf0ee 4de3ca 00494f 2d4041 fd968f 5cd1a3 d4b54f 5bc4fc d0a0f3 32d1c9 bac7c8 708586 fec3be 88ecc2 efd27a a4ddff e5c5fe 6fece5 f0f7f7"],
  ["cocoa", "Cocoa", "2a1d15 efe3cf eac07a 533d2e 483f3a eb9d90 a6bf7b d4ae6c 6cc1e2 e59bb7 71c8ab c9c3bf 887e78 ffbaae c1d89b ebc88d 8fdaf8 fcb7d0 93e0c5 f8f4f2"],
  ["night-market", "Night market", "0a0b19 edeef7 52f184 342d69 282933 ff8893 37d16c c9b200 7ab4fe f27fea 0cc9d1 c2c3cb 7e7f8b fec2c6 76f396 efd62d b9d7fe ffb9f8 0cf1fa f4f5f9"],
  ["linen", "Linen", "f8f3eb 30271f b64e10 e2d2bb 282622 a04038 27762f 8a5601 1666aa 8b4486 057176 6b6864 77746f 8f2a25 046519 734802 005494 7a3076 015f63 181612"],
  ["meadow", "Meadow", "f1f8eb 1c2b1f 2e7c35 c8e0bc 252822 994138 237236 7a5b01 016799 824585 017067 676a64 72766f 882c25 016123 664b00 015580 713275 065d55 141712"],
  ["clear-morning", "Clear morning", "f0f8fc 1b2835 0574c7 bcddf1 23272a a43a3d 057743 855904 2063b0 764aa2 02707e 646a6d 707578 92232b 046337 6f4a04 0051a0 663692 045d69 121719"],
  ["blossom", "Blossom", "fdf1f6 3a2330 c93f76 f3cfdf 2a2527 a93a4b 047b37 8d5904 3c60b8 964086 00747e 6d6769 797275 941e36 02642b 734802 284aa5 822773 035e66 191517"],
  ["dune", "Dune", "f1e7d2 2e2419 9e4421 d8c59f 2a261c 8d3a2f 3a651b 774f00 015e8c 833a67 026662 6b655b 787267 7c261c 295400 614003 024d73 722656 015350 1a150d"],
  ["chalk", "Chalk", "fafafa 1b1b1b 1b1b1b d7dbe1 2a2526 894843 3a6b3d 7b5518 395f8f 6d4e83 006b74 6d6769 797374 72302d 215525 624000 204879 57376d 055259 191516"],
];

const read = (line: string): Colors => Object.fromEntries(line.split(" ").map((c, i) => [COLOR_KEYS[i], `#${c}`])) as Colors;
export const BUILT_IN: readonly Theme[] = ROWS.map(([id, name, line]) => ({ id, name, colors: read(line) }));
export const BUILT_IN_IDS: readonly string[] = BUILT_IN.map((t) => t.id);
