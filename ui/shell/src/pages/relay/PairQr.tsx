import { useMemo } from "preact/hooks";
import { encode } from "uqr";

/** All encoding stays in this process; no image URL or external QR service sees the grant. */
export function PairQr({ value }: { value: string }) {
  const qr = useMemo(() => {
    const { data, size } = encode(value, { ecc: "M", border: 4 });
    const path = data.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x} ${y}h1v1h-1z`] : [])).join("");
    return { size, path };
  }, [value]);
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${qr.size} ${qr.size}`} width="240" height="240"
    style={{ maxWidth: "100%", height: "auto" }} role="img" aria-label="Scan to pair this device in a browser" shape-rendering="crispEdges">
    <rect width={qr.size} height={qr.size} fill="#fff" />
    <path d={qr.path} fill="#000" />
  </svg>;
}
