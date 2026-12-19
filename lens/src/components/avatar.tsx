/** Deterministic identicon from a wallet address (5x5 mirrored grid). */
export function Avatar({ address, size = 36 }: { address: string; size?: number }) {
  const hex = address.toLowerCase().replace(/^0x/, "").padEnd(40, "0");
  const cells: boolean[] = [];
  for (let i = 0; i < 15; i++) cells.push(parseInt(hex[i], 16) % 2 === 0);
  const hue = (parseInt(hex.slice(30, 34), 16) % 70) + 120; // greens → teals, on-brand
  const color = `hsl(${hue} 85% 66%)`;
  const rects = [];
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 5; x++) {
      const col = x < 3 ? x : 4 - x;
      if (cells[y * 3 + col]) rects.push(<rect key={`${x}-${y}`} x={x + 1} y={y + 1} width={1} height={1} fill={color} />);
    }
  return (
    <svg width={size} height={size} viewBox="0 0 7 7" className="shrink-0 rounded-xl bg-panel-2" aria-hidden shapeRendering="crispEdges">
      {rects}
    </svg>
  );
}
