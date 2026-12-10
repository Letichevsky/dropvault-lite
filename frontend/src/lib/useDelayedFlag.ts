import { useEffect, useRef, useState } from 'react';

/**
 * Loading indicators without flicker.
 *
 * - Shown only if the work is still running after `delayMs` (default 150 ms): a fast answer
 *   never flashes a spinner or skeletons.
 * - Once shown, kept for at least `minMs` (default 300 ms), so it never blinks on and off.
 */
export function useDelayedFlag(active: boolean, { delayMs = 150, minMs = 300 } = {}): boolean {
  const [visible, setVisible] = useState(false);
  const shownAt = useRef(0);

  useEffect(() => {
    if (active && !visible) {
      const t = setTimeout(() => {
        shownAt.current = Date.now();
        setVisible(true);
      }, delayMs);
      return () => clearTimeout(t);
    }
    if (!active && visible) {
      const left = Math.max(0, minMs - (Date.now() - shownAt.current));
      const t = setTimeout(() => setVisible(false), left);
      return () => clearTimeout(t);
    }
  }, [active, visible, delayMs, minMs]);

  return visible;
}
