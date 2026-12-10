import { useEffect, useRef } from 'react';

/**
 * Calls onReach when the returned sentinel element comes within `margin` of the viewport.
 * The margin starts loading the next page before the player reaches the end, so they rarely
 * see the skeletons at all. Native IntersectionObserver, no scroll listeners.
 */
export function useInfiniteScroll(onReach: () => void, enabled: boolean, margin = '600px') {
  const ref = useRef<HTMLDivElement | null>(null);
  const callback = useRef(onReach);
  useEffect(() => {
    callback.current = onReach;
  }, [onReach]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) callback.current();
      },
      { rootMargin: `${margin} 0px` },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, margin]);

  return ref;
}
