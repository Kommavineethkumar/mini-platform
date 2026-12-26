const NUMBER = /^[(+-]?\s?[$€£¥₹]?\s?\d[\d.,\s]*\s?[%$€£¥₹]?\)?$/;

/** Pure: which columns of a table hold only numbers under their heading, so their figures can line up on the right. */
export function numberColumns(rows: readonly (readonly string[])[]): Set<number> {
  const out = new Set<number>(), body = rows.slice(1);
  for (let ci = 0; ci < (rows[0]?.length ?? 0); ci++) {
    const cells = body.map((row) => row[ci]?.trim() ?? "").filter(Boolean);
    if (cells.length > 0 && cells.every((cell) => NUMBER.test(cell))) out.add(ci);
  }
  return out;
}
