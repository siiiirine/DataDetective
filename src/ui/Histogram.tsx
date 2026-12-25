import type { Histogram as Bins } from '@/stats/describe';
import { date, number } from './format';
import { MiniBars } from './MiniBars';

export function HistogramStrip({ bins, dates = false, name }: { bins: Bins; dates?: boolean; name: string }) {
  if (bins.counts.length === 0) return null;
  const text = dates ? date : number;
  const [from, to] = [text(bins.edges[0]!), text(bins.edges.at(-1)!)];
  return (
    <div>
      <MiniBars counts={bins.counts} label={`Distribution of ${name} from ${from} to ${to}`} />
      <div className="mt-1 flex justify-between font-mono text-xs text-muted">
        <span>{from}</span>
        <span>{to}</span>
      </div>
    </div>
  );
}
