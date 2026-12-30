// @vitest-environment happy-dom
// The place of a live piece: Reload closes its page and opens it anew, and only that piece's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ ran: [] as string[], closed: [] as string[] }));
vi.mock("../pieces/runPiece", () => ({
  runPiece: (_ops: unknown, o: { piece: { id: string } }) => {
    f.ran.push(o.piece.id);
    return { placed() {}, seen() {}, wake() {}, close() { f.closed.push(o.piece.id); } };
  },
}));

import type { Piece } from "../pieces/piece";
import { reloadPiece } from "../pieces/piecesLab";
import { PieceSpot } from "./PieceSpot";

const piece = (id: string): Piece => ({ id, name: id, url: "https://search.example/", find: { path: "#bar" }, size: { w: 584, h: 52 } });

it("opens one piece's page anew when it is asked to reload", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(<><PieceSpot piece={piece("p1")} most={200} open={() => {}} say={() => {}} /><PieceSpot piece={piece("p2")} most={200} open={() => {}} say={() => {}} /></>, root); });
  expect([f.ran, f.closed]).toEqual([["p1", "p2"], []]);
  await act(async () => { reloadPiece("p1"); });
  expect([f.ran, f.closed]).toEqual([["p1", "p2", "p1"], ["p1"]]);
  await act(async () => { render(null, root); });
  root.remove();
});
