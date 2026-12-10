import { formatDuration, useSecondsLeft } from '../lib/ticker';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * A small self-contained countdown: only this component re-renders every second.
 *
 * Accessibility: the ticking digits are hidden from screen readers (aria-hidden), so they are
 * not read out every second. Screen readers get a static sentence with the absolute time
 * ("Opens at Dec 10, 2026, 12:05"), which does not change while the timer runs.
 */
export function Countdown({ target, label, className }: { target: Date; label: string; className?: string }) {
  const secondsLeft = useSecondsLeft(target);
  return (
    <span className={className}>
      <time dateTime={target.toISOString()} aria-hidden="true" className="tabular-nums">
        {formatDuration(secondsLeft)}
      </time>
      <span className="sr-only">
        {label} {timeFormat.format(target)}
      </span>
    </span>
  );
}
