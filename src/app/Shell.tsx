import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { Moon, Sun } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTheme } from '@/ui/theme';
import { Commands } from './Commands';

const link = 'rounded-md px-3 py-1.5 text-sm font-medium text-muted hover:bg-raised hover:text-ink [&.active]:bg-raised [&.active]:text-ink';

export function Shell() {
  const { theme, toggle } = useTheme();
  const nav = useRef<HTMLElement>(null);
  const path = useRouterState({ select: (s) => s.location.pathname });
  // On a phone the links do not all fit, so the current one is brought into view.
  useEffect(() => {
    const [box, active] = [nav.current, nav.current?.querySelector<HTMLElement>('.active')];
    if (box && active) box.scrollLeft = active.offsetLeft - box.offsetLeft - (box.clientWidth - active.offsetWidth) / 2;
  }, [path]);
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:p-3">
        Skip to content
      </a>
      <header className="frame-top sticky top-0 z-30 border-b border-line bg-canvas">
        <div className="mx-auto flex max-w-[88rem] flex-wrap items-center gap-x-5 gap-y-2 px-5 py-2.5">
          <Link to="/" className="flex items-center gap-2.5 font-display text-lg font-semibold tracking-tight">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={28} height={28} />
            DataDetective
          </Link>
          <nav ref={nav} aria-label="Main" className="flex gap-0.5 overflow-x-auto max-md:order-last max-md:w-full">
            <Link to="/" className={link} activeOptions={{ exact: true }}>
              Projects
            </Link>
            <Link to="/datasets" className={`${link} whitespace-nowrap`}>
              Sample datasets
            </Link>
            <Link to="/challenges" className={link}>
              Challenges
            </Link>
            <Link to="/learn" className={link}>
              Learn
            </Link>
            <Link to="/settings" className={link}>
              Settings
            </Link>
          </nav>
          <Commands />
          <button
            type="button"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              toggle({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
            }}
            aria-label={`Use ${next} theme`}
            className="rounded-md p-2 text-muted hover:bg-raised hover:text-ink"
          >
            {theme === 'dark' ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
          </button>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[88rem] flex-1 px-5 py-8 outline-none">
        <Outlet />
      </main>
      <footer className="border-t border-line px-5 py-4 text-center text-xs text-muted">
        Everything runs in this browser. No account, no tracking, no uploads.{' '}
        <a href={`${import.meta.env.BASE_URL}licences.txt`} className="underline underline-offset-4 hover:text-ink">
          Licences of the software used
        </a>
      </footer>
    </div>
  );
}
