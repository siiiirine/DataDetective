import { useLayoutEffect, useRef } from 'react';

/** Moves the element with the class "slider" behind the current choice, whenever that or the layout changes. */
export function useSlider<E extends HTMLElement>(current: string, selector: string) {
  const box = useRef<E>(null);
  useLayoutEffect(() => {
    const parent = box.current;
    const marker = parent?.querySelector<HTMLElement>(':scope > .slider');
    if (!parent || !marker) return;
    const place = () => {
      const chosen = parent.querySelector<HTMLElement>(selector);
      marker.style.opacity = chosen ? '1' : '0';
      if (!chosen) return;
      marker.style.width = `${chosen.offsetWidth}px`;
      marker.style.height = `${chosen.offsetHeight}px`;
      marker.style.transform = `translate(${chosen.offsetLeft}px, ${chosen.offsetTop}px)`;
    };
    place();
    const watcher = new ResizeObserver(place);
    watcher.observe(parent);
    return () => watcher.disconnect();
  }, [current, selector]);
  return box;
}
