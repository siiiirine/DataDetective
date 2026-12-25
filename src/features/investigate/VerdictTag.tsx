import { CircleCheck, CircleDashed, CircleHelp, CircleX } from 'lucide-react';
import { verdictLabels, type Verdict } from '@/core/investigation';

const looks = {
  open: { Icon: CircleDashed, tone: 'text-muted' },
  supported: { Icon: CircleCheck, tone: 'text-good' },
  'not-supported': { Icon: CircleX, tone: 'text-bad' },
  inconclusive: { Icon: CircleHelp, tone: 'text-warn' },
};

export function VerdictTag({ verdict }: { verdict: Verdict }) {
  const { Icon, tone } = looks[verdict];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap text-ink">
      <Icon size={16} aria-hidden className={tone} />
      {verdictLabels[verdict]}
    </span>
  );
}
