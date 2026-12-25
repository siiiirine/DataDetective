import { useMemo, useState } from 'react';
import type { Pack } from '@/media/pack';
import { classWeights, manifest, normalisation, plan as planOf, sizeChoices, spareCopies, trainingCode } from '@/media/prepare';
import type { Prepared } from '@/media/types';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { download } from '@/ui/download';
import { Field, Select, TextInput } from '@/ui/form';
import { count, percent, plural } from '@/ui/format';
import { Panel } from '@/ui/Panel';

const shares = { keep: 'As in the dataset', '80-10': '80% train, 10% validation, 10% test', '70-15': '70% train, 15% validation, 15% test', '80-20': '80% train, 20% validation', '80-0': '80% train, 20% test' };
const shareKey = (split: Prepared['split']) => (split ? `${Math.round(100 * split.train)}-${Math.round(100 * split.validation)}` : 'keep');

/** From decisions to the files a training script needs. */
export function Prepare({ pack, onShow }: { pack: Pack; onShow: (items: number[], title: string) => void }) {
  const { header } = pack;
  const project = useSession((s) => s.open!.project);
  const update = useSession((s) => s.update);
  const { prepared } = project;
  const [copied, setCopied] = useState(false);
  const chosen = useMemo(() => planOf(header, prepared), [header, prepared]);
  const scale = useMemo(() => normalisation(header, chosen), [header, chosen]);
  const weights = useMemo(() => classWeights(chosen), [chosen]);
  const sizes = useMemo(() => sizeChoices(header, chosen), [header, chosen]);
  const spare = useMemo(() => spareCopies(header).filter((i) => !prepared.out.includes(i)), [header, prepared.out]);
  const code = useMemo(() => trainingCode(header, chosen), [header, chosen]);
  const change = (next: Partial<Prepared>) => void update((p) => ({ prepared: { ...p.prepared, ...next } }));
  const splits = new Map<string, number>();
  for (const i of chosen.used) splits.set(chosen.split(i) || 'No split', (splits.get(chosen.split(i) || 'No split') ?? 0) + 1);
  const corrected = Object.keys(prepared.labels).length;
  const unit = { images: 'longest side in pixels', signals: 'steps', texts: 'words' }[header.kind];

  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <Panel title="What goes into training" description="Your decisions only change what is written here. The files and the table stay as they were.">
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-3">
          <p>
            <span className="font-display text-4xl font-semibold tabular-nums">{count(chosen.used.length)}</span> <span className="text-muted">of {count(header.items.length)} items</span>
          </p>
          <p className="text-sm text-muted">
            {plural(prepared.out.length, 'item')} left out, {plural(corrected, 'label')} corrected
          </p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {spare.length > 0 && <Button onClick={() => change({ out: [...prepared.out, ...spare].sort((a, b) => a - b) })}>Leave out {plural(spare.length, 'spare copy', 'spare copies')}</Button>}
          {prepared.out.length > 0 && (
            <>
              <Button variant="secondary" onClick={() => onShow(prepared.out, 'Left out')}>
                Show what is left out
              </Button>
              <Button variant="secondary" onClick={() => change({ out: [] })}>
                Use everything again
              </Button>
            </>
          )}
        </div>
        <div className="mt-6 flex flex-wrap items-end gap-3 border-t border-line pt-5">
          <Field label="Splits">
            <Select
              value={shareKey(prepared.split)}
              onChange={(event) => {
                const [train, validation] = event.target.value.split('-').map((v) => Number(v) / 100);
                change({ split: event.target.value === 'keep' ? null : { train: train!, validation: validation!, seed: prepared.split?.seed ?? 1 } });
              }}
            >
              {Object.entries(shares).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          {prepared.split && (
            <Field label="Seed">
              <TextInput inputMode="numeric" className="w-24" value={prepared.split.seed} onChange={(event) => /^\d{1,9}$/.test(event.target.value) && change({ split: { ...prepared.split!, seed: Number(event.target.value) } })} />
            </Field>
          )}
          <p className="pb-2 text-sm" role="status">
            {[...splits].map(([name, n]) => `${name}: ${count(n)}`).join(' · ')}
          </p>
        </div>
        {prepared.split && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted">Copies always stay together, and each label is divided in the same proportion. If several items come from one person, device or recording, split by that instead: this app cannot know it from the files.</p>}
      </Panel>

      {(scale.channels.length > 0 || weights.length > 1) && (
        <Panel title="Numbers for your training script" description={scale.trainingOnly ? `Calculated from the ${count(scale.items)} training items only, so nothing leaks from validation or test.` : 'There is no training split, so all items were used. Choose splits above to avoid leaking test information.'}>
          <div className="grid items-start gap-5 md:grid-cols-2">
            {scale.channels.length > 0 && <DataTable label="Mean and spread of each channel" columns={['Channel', 'Mean', 'Standard deviation']} rows={scale.channels.map((c) => [c.name, c.mean, c.sd])} />}
            {weights.length > 1 && <DataTable label="Weights of the labels" columns={['Label', 'Training items', 'Weight']} rows={weights.map((w) => [w.name, w.count, w.weight])} />}
          </div>
          {header.kind === 'images' && <p className="mt-3 text-sm text-muted">Measured on copies reduced to at most 256 pixels a side, with values from 0 to 1. Every image counts equally. For a network trained on ImageNet, use the values that came with it instead.</p>}
          <pre tabIndex={0} role="region" aria-label="Code" className="mt-4 overflow-x-auto rounded-md border border-line bg-canvas p-4 font-mono text-xs leading-relaxed">
            {code}
          </pre>
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => {
              void navigator.clipboard.writeText(code).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </Panel>
      )}

      <Panel title={header.kind === 'images' ? 'Choose an image size' : 'Choose a length'} description={`What each common size would cost, measured by ${unit}.`}>
        <DataTable
          label="Cost of each size"
          columns={[unit, header.kind === 'images' ? 'Images that lose detail' : 'Items that would be cut', header.kind === 'images' ? 'Enlarged or filled' : 'Filled with padding']}
          rows={sizes.map((s) => [s.size, percent(s.larger), percent(s.filled)])}
        />
      </Panel>

      <Panel title="Save the list of files" description="A CSV file with the name, label and split of every item in use. Point your data loader at it instead of moving files.">
        <Button onClick={() => download(`${project.name} files.csv`, manifest(header, chosen), 'text/csv')}>Save as CSV</Button>
      </Panel>
    </div>
  );
}
