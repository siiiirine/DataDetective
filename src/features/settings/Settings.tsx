import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { toAppError, type AppError } from '@/core/errors';
import { exploreLimits, useSettings, type Settings as Values } from '@/session/settings';
import { deleteProject, listProjects } from '@/storage/projects';
import { storageStatus, type StorageStatus } from '@/storage/status';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, TextInput } from '@/ui/form';
import { bytes, count, plural } from '@/ui/format';
import { Panel } from '@/ui/Panel';

const modes: { id: Values['mode']; label: string; text: string }[] = [
  { id: 'guided', label: 'Guided', text: 'Each stage says what it is for, what to check, and what to do next. Good for learning.' },
  { id: 'advanced', label: 'Advanced', text: 'No guidance, and the settings of models are open from the start. Every feature is available in both.' },
];

export function Settings() {
  const { mode, change } = useSettings();
  return (
    <div className="grid max-w-3xl gap-5">
      <h1 className="text-4xl font-semibold sm:text-5xl">Settings</h1>
      <Panel title="How much guidance to show">
        <div role="radiogroup" aria-label="Guidance" className="grid gap-3 text-sm">
          {modes.map((m) => (
            <label key={m.id} className="flex cursor-pointer items-baseline gap-3">
              <input type="radio" name="mode" className="accent-action" checked={mode === m.id} onChange={() => change({ mode: m.id })} />
              <span>
                <span className="font-medium">{m.label}</span>
                <span className="mt-0.5 block leading-relaxed text-muted">{m.text}</span>
              </span>
            </label>
          ))}
        </div>
      </Panel>
      <Panel title="Limits of automatic exploration" description="Higher limits take longer. Results always say when they come from a sample.">
        <div className="flex flex-wrap gap-5">
          <Limit name="sampleSize" label="Rows compared at most" />
          <Limit name="maxColumns" label="Columns compared at most" />
        </div>
      </Panel>
      <Storage />
      <Panel title="This device" description="Checks whether this browser can run every part of DataDetective, and how fast.">
        <Link to="/system" className="text-sm text-action underline underline-offset-4">
          Open the system check
        </Link>
      </Panel>
    </div>
  );
}

function Limit({ name, label }: { name: 'sampleSize' | 'maxColumns'; label: string }) {
  const value = useSettings((s) => s[name]);
  const change = useSettings((s) => s.change);
  const { min, max } = exploreLimits[name];
  const [text, setText] = useState(String(value));
  const number = Number(text);
  const valid = Number.isInteger(number) && number >= min && number <= max;
  return (
    <Field label={label} hint={`A whole number from ${count(min)} to ${count(max)}.`}>
      <TextInput
        type="number"
        min={min}
        max={max}
        aria-invalid={!valid}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const next = e.target.valueAsNumber;
          if (Number.isInteger(next) && next >= min && next <= max) change({ [name]: next });
        }}
        onBlur={() => !valid && setText(String(value))}
      />
    </Field>
  );
}

function Storage() {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [projects, setProjects] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const refresh = useCallback(
    () =>
      Promise.all([storageStatus(), listProjects()]).then(
        ([next, list]) => {
          setStatus(next);
          setProjects(list.map((p) => p.id));
        },
        (problem: unknown) => setError(toAppError(problem)),
      ),
    [],
  );
  useEffect(() => void refresh(), [refresh]);
  const removeAll = async () => {
    try {
      for (const id of projects) await deleteProject(id);
      setConfirming(false);
      await refresh();
    } catch (problem) {
      setError(toAppError(problem));
    }
  };
  return (
    <Panel title="Your data" description="Projects are stored in this browser, on this device. Nothing is sent anywhere, so there is also no copy to recover.">
      <div className="grid justify-items-start gap-3 text-sm">
        <p role="status">
          {plural(projects.length, 'project')}
          {status?.usedBytes != null && `, using ${bytes(status.usedBytes)} including the app itself`}
          {status?.persistent === false && '. The browser may delete them when space runs low, so export what matters'}.
        </p>
        {error && <ErrorNotice error={error} />}
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            Delete all {plural(projects.length, 'project')} and their data? This cannot be undone.
            <Button variant="secondary" onClick={() => void removeAll()}>
              Delete everything
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Keep
            </Button>
          </div>
        ) : (
          <Button variant="secondary" disabled={projects.length === 0} onClick={() => setConfirming(true)}>
            Delete all projects…
          </Button>
        )}
      </div>
    </Panel>
  );
}
