import { ArrowLeft, ArrowRight, FileDown, Play, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildSlides, slidesDocument, type Slide } from '@/engine/slides';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useMaterial } from './useMaterial';

/** A talk about the project: chosen here, shown full screen, or saved as one file. */
export function Slides() {
  const { project, overview } = useSession((s) => s.open!);
  const material = useMaterial();
  const [generatedAt] = useState(() => Date.now());
  const [left, setLeft] = useState<string[]>([]);
  const [showing, setShowing] = useState<number | null>(null);
  const all = useMemo(
    () => (material.data && !material.stale ? buildSlides({ ...material.data, project, version: overview.version, generatedAt }) : null),
    [material.data, material.stale, project, overview.version, generatedAt],
  );
  if (material.error) return <ErrorNotice error={material.error} />;
  if (!all) return <ProgressNotice progress={material.progress ?? { label: 'Preparing the slides', fraction: null }} />;
  const slides = all.filter((s) => !left.includes(s.id));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold">Slides from this project</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">Made of its discoveries, tests and your own conclusions. Untick what you do not want to show. The author, objective and conclusions come from the report.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!slides.length} onClick={() => setShowing(0)}>
            <Play size={16} aria-hidden /> Present
          </Button>
          <Button variant="secondary" disabled={!slides.length} onClick={() => download(`${project.name} slides.html`, slidesDocument(project.name, slides), 'text/html')}>
            <FileDown size={16} aria-hidden /> Save as HTML
          </Button>
        </div>
      </div>
      <ol className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {all.map((slide) => {
          const used = !left.includes(slide.id);
          return (
            <li key={slide.id} className="min-w-0">
              <div className={`@container relative aspect-video overflow-hidden rounded-lg border border-line bg-white text-[#14181b] transition-[border-color,box-shadow,opacity] duration-200 ${used ? 'hover:border-muted hover:shadow-lift' : 'opacity-35'}`}>
                <div aria-hidden className="h-full">
                  <SlideBody slide={slide} />
                </div>
                <button type="button" disabled={!used} onClick={() => setShowing(slides.indexOf(slide))} className="absolute inset-0 rounded-lg">
                  <span className="sr-only">Present from: {slide.title}</span>
                </button>
              </div>
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={used} onChange={() => setLeft(used ? [...left, slide.id] : left.filter((k) => k !== slide.id))} />
                <span className="truncate">{slide.title}</span>
              </label>
            </li>
          );
        })}
      </ol>
      {showing !== null && <Show slides={slides} start={showing} name={project.name} onClose={() => setShowing(null)} />}
    </div>
  );
}

/** Sizes follow the width of the slide, so a small picture of it and the full screen look the same. */
function SlideBody({ slide }: { slide: Slide }) {
  return (
    <div className="flex h-full flex-col justify-center gap-[2.2cqw] px-[6cqw] py-[4cqw] font-sans leading-snug">
      <p className={`font-display font-semibold tracking-tight text-balance break-words ${slide.opening ? 'text-[5.6cqw] leading-[1.05]' : 'text-[3.7cqw] leading-[1.1]'}`}>{slide.title}</p>
      {slide.figures && (
        <div className="flex flex-wrap gap-x-[6cqw] gap-y-[2cqw]">
          {slide.figures.map((f) => (
            <p key={f.label}>
              <span className="block font-display text-[7cqw] leading-none font-semibold tracking-tight">{f.value}</span>
              <span className="mt-[0.8cqw] block text-[1.9cqw] text-[#525c64]">{f.label}</span>
            </p>
          ))}
        </div>
      )}
      {slide.points?.map((text) => (
        <p key={text} className={`line-clamp-4 max-w-[80cqw] text-[2.1cqw] ${!slide.opening && slide.points!.length > 1 ? 'border-l-[0.3cqw] border-[#14181b] pl-[1.6cqw]' : ''}`}>
          {text}
        </p>
      ))}
      {slide.chart && <div className="min-h-0 flex-1 [&_svg]:mx-auto [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: slide.chart }} />}
      {slide.note && <p className="line-clamp-3 max-w-[84cqw] text-[1.35cqw] text-[#525c64]">{slide.note}</p>}
    </div>
  );
}

function Show({ slides, start, name, onClose }: { slides: Slide[]; start: number; name: string; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(start);
  const slide = slides[at]!;
  useEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    // Full screen may be refused. The slides then fill the window instead.
    void dialog.requestFullscreen?.().catch(() => undefined);
    const left = () => !document.fullscreenElement && onClose();
    const timer = setTimeout(() => document.fullscreenElement && document.addEventListener('fullscreenchange', left), 600);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('fullscreenchange', left);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      dialog.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- opened once
  }, []);
  const go = (to: number) => setAt(Math.max(0, Math.min(slides.length - 1, to)));
  const control = 'rounded-md p-2 text-[#b6bfc6] hover:text-white disabled:opacity-35';
  return (
    <dialog
      ref={box}
      aria-label={`Slides of ${name}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1, ArrowDown: 1, ArrowUp: -1 }[event.key];
        const space = event.key === ' ' && !(event.target as Element).closest('button');
        const edge = { Home: 0, End: slides.length - 1 }[event.key];
        if (step === undefined && !space && edge === undefined) return;
        event.preventDefault();
        go(edge ?? at + (step ?? 1));
      }}
      className="m-0 h-dvh max-h-none w-dvw max-w-none bg-[#0e1012] p-0 text-[#14181b]"
    >
      <div className="grid h-full grid-rows-[minmax(0,1fr)_auto]">
        <div className="grid min-h-0 place-items-center p-2 [container-type:size]">
          <div key={slide.id} role="group" aria-roledescription="slide" aria-label={`${at + 1} of ${slides.length}: ${slide.title}`} className="@container arrive aspect-video w-[min(100cqw,177.78cqh)] overflow-hidden rounded-md bg-white">
            <SlideBody slide={slide} />
          </div>
        </div>
        <div className="relative flex items-center gap-2 px-4 py-2 text-sm text-[#b6bfc6]">
          <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 origin-left bg-white transition-transform duration-300" style={{ transform: `scaleX(${(at + 1) / slides.length})` }} />
          <button type="button" autoFocus className={control} aria-label="Previous slide" disabled={at === 0} onClick={() => go(at - 1)}>
            <ArrowLeft size={20} aria-hidden />
          </button>
          <button type="button" className={control} aria-label="Next slide" disabled={at === slides.length - 1} onClick={() => go(at + 1)}>
            <ArrowRight size={20} aria-hidden />
          </button>
          <span aria-live="polite" className="font-mono tabular-nums">
            {at + 1} of {slides.length}
          </span>
          <button type="button" className={`${control} ml-auto`} aria-label="End the presentation" onClick={onClose}>
            <X size={20} aria-hidden />
          </button>
        </div>
      </div>
    </dialog>
  );
}
