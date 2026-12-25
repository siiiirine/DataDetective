/** A small bar strip for shape at a glance. The text label carries the information for screen readers. */
export function MiniBars({ counts, label, height = 56 }: { counts: number[]; label: string; height?: number }) {
  const max = Math.max(...counts, 1);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${counts.length} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      {counts.map((value, i) => {
        const size = value === 0 ? 0 : Math.max(1, (value / max) * height);
        return <rect key={i} x={i + 0.06} width={0.88} y={height - size} height={size} className="fill-data" />;
      })}
    </svg>
  );
}
