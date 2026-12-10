import { formatCoins } from '../ui/errors';

/**
 * Coin pack art: a fan of 1 to 7 copies of the game's coin, more for bigger packs, plus the
 * amount. The coin is always an <img> (its SVG ids would clash if inlined), and every copy
 * shares one URL, so the browser downloads it once.
 *
 * Tiers come from the pack's amount (the API's `coins`), never from parsing the name.
 */
export function coinCount(coins: number): number {
  if (coins <= 500) return 1;
  if (coins <= 1_200) return 2;
  if (coins <= 2_500) return 3;
  if (coins <= 6_500) return 5;
  return 7;
}

// Static class lists (Tailwind needs literal class names). The middle coin sits on top and
// slightly higher; coins to the sides tilt outwards, like a fan.
const LAYOUT: Record<number, string[]> = {
  1: ['z-10'],
  2: ['z-10 -rotate-6', 'z-20 rotate-6'],
  3: ['z-10 -rotate-12 translate-y-2', 'z-30 -translate-y-1', 'z-20 rotate-12 translate-y-2'],
  5: [
    'z-10 -rotate-[20deg] translate-y-4',
    'z-20 -rotate-[10deg] translate-y-1',
    'z-50 -translate-y-1',
    'z-30 rotate-[10deg] translate-y-1',
    'z-10 rotate-[20deg] translate-y-4',
  ],
  7: [
    'z-10 -rotate-[27deg] translate-y-7',
    'z-20 -rotate-[18deg] translate-y-3',
    'z-30 -rotate-[9deg] translate-y-1',
    'z-50 -translate-y-1',
    'z-30 rotate-[9deg] translate-y-1',
    'z-20 rotate-[18deg] translate-y-3',
    'z-10 rotate-[27deg] translate-y-7',
  ],
};

const SPACING: Record<number, string> = {
  1: '',
  2: '-space-x-6',
  3: '-space-x-8',
  5: '-space-x-10',
  7: '-space-x-12',
};

export function CoinFan({ coinUrl, coins }: { coinUrl: string; coins: number }) {
  const n = coinCount(coins);
  return (
    <div className="flex flex-col items-center gap-2">
      <div aria-hidden="true" data-testid="coin-fan" className={`flex items-end ${SPACING[n]}`}>
        {LAYOUT[n]!.map((cls, i) => (
          <img
            key={i}
            src={coinUrl}
            alt=""
            width={72}
            height={72}
            decoding="async"
            className={`relative h-[72px] w-[72px] drop-shadow-[0_6px_10px_rgba(0,0,0,0.6)] ${cls}`}
          />
        ))}
      </div>
      <span className="rounded-md bg-ink-950/70 px-2.5 py-0.5 text-lg font-bold tabular-nums text-gold-400 backdrop-blur">
        {formatCoins(coins)}
      </span>
    </div>
  );
}

/** Bundle bonus: a small coin and the amount, in a corner of the image. */
export function BonusBadge({ coinUrl, coins }: { coinUrl: string; coins: number }) {
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-ink-950/80 py-1 pl-1 pr-3 text-sm font-semibold text-gold-400 backdrop-blur">
      <img src={coinUrl} alt="" width={22} height={22} className="h-[22px] w-[22px]" />
      <span aria-hidden="true">+{formatCoins(coins)}</span>
      <span className="sr-only">Bonus: {formatCoins(coins)} coins</span>
    </span>
  );
}
