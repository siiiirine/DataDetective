import { useNavigate, useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import { terms } from '@/content/terms';
import { learnViews, type LearnView } from '@/session/stages';
import { TextInput } from '@/ui/form';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { SampleSize } from './SampleSize';
import { TestGuide } from './TestGuide';

export function Learn() {
  const { view = 'size' } = useSearch({ from: '/learn' });
  const navigate = useNavigate();
  const show = (next: LearnView) => void navigate({ to: '/learn', search: { view: next }, replace: true, viewTransition: false });
  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-8">
      <div>
        <h1 className="text-4xl font-semibold sm:text-5xl">Learn</h1>
        <p className="mt-3 max-w-2xl text-lg leading-relaxed text-muted">Plan a study before you collect data, find the right test, and look up what a word means.</p>
      </div>
      <ViewSwitch views={learnViews} view={view} onChange={show} />
      {view === 'size' && <SampleSize />}
      {view === 'test' && <TestGuide />}
      {view === 'words' && <Words />}
    </div>
  );
}

function Words() {
  const [text, setText] = useState('');
  const wanted = text.trim().toLowerCase();
  const shown = terms.filter((t) => `${t.name} ${t.text} ${t.trap ?? ''}`.toLowerCase().includes(wanted));
  return (
    <section aria-label="Words explained">
      <TextInput type="search" aria-label="Search the words" placeholder="Search, such as p-value" value={text} onChange={(e) => setText(e.target.value)} className="min-h-11 w-full max-w-md px-3.5 text-base" />
      <p role="status" className="mt-2 text-sm text-muted">
        {shown.length === 0 ? `Nothing here about “${text.trim()}”.` : wanted ? `${shown.length} of ${terms.length} words` : `${terms.length} words`}
      </p>
      <dl className="mt-5 gap-x-12 lg:columns-2">
        {shown.map((t) => (
          <div key={t.name} className="break-inside-avoid border-t border-line py-5">
            <dt className="font-display text-lg font-semibold">{t.name}</dt>
            <dd className="mt-1.5 leading-relaxed">{t.text}</dd>
            {t.trap && <dd className="mt-2 border-l-2 border-warn pl-3 text-sm leading-relaxed text-muted">{t.trap}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}
