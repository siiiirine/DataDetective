import { useState } from 'react';
import { useMediaImport } from '@/session/media';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Field, Select, TextInput } from '@/ui/form';
import { plural } from '@/ui/format';

const nouns = { images: ['image', 'images'], signals: ['signal', 'signals'], texts: ['text', 'texts'] } as const;

/** Shows how the files were understood before anything is measured. */
export function ImportReview({ onDone }: { onDone: (id: string) => void }) {
  const { plan, name, start, cancel } = useMediaImport();
  const [reading, setReading] = useState(plan?.readings[0]?.id ?? '');
  const [size, setSize] = useState('128');
  if (!plan || plan.kind === 'table') return null;
  const windows = reading === 'windows';
  const valid = !windows || (/^\d+$/.test(size) && Number(size) >= 4);
  const chosen = /pixels|grey/.test(reading) ? 'images' : reading ? 'signals' : plan.kind;
  return (
    <Dialog title={windows ? 'One long recording' : `${plural(plan.count, nouns[chosen][0], nouns[chosen][1])} found`} onClose={cancel}>
      <div className="grid gap-4 text-sm leading-relaxed">
        <ul className="grid gap-1.5">
          {plan.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        {plan.readings.length > 1 && (
          <Field label="Read the numbers as" hint="Choose another reading if this does not match how you saved the array.">
            <Select value={reading} onChange={(event) => setReading(event.target.value)}>
              {plan.readings.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {windows && (
          <Field label="Steps in each window">
            <TextInput inputMode="numeric" value={size} aria-invalid={!valid} onChange={(event) => setSize(event.target.value)} />
          </Field>
        )}
        <p className="text-muted">
          Each {nouns[chosen][0]} is measured and becomes one row of a table. Small previews are saved in this browser. The original files are neither copied nor sent anywhere.
        </p>
        <div className="flex gap-2">
          <Button disabled={!valid} onClick={() => void start(reading, Number(size)).then((id) => id && onDone(id))}>
            Measure and open
          </Button>
          <Button variant="secondary" onClick={cancel}>
            Cancel
          </Button>
        </div>
        <p className="sr-only">{name}</p>
      </div>
    </Dialog>
  );
}
