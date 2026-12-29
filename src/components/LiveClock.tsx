import { useEffect, useState } from 'react';
import {
  formatHalifaxLiveClock,
  getActiveFxSessionNy,
} from '../../shared/time.ts';

export function LiveClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const { dateLabel, timeLabel, tzLabel } = formatHalifaxLiveClock(now);
  const session = getActiveFxSessionNy(now);

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
      <span className="font-mono font-semibold tabular-nums text-white">
        {timeLabel}
      </span>
      <span className="text-slate-400">
        {tzLabel} · {dateLabel}
      </span>
      <span aria-hidden="true" className="text-slate-600">·</span>
      <span
        className={
          session === 'Market Closed'
            ? 'text-slate-400 font-medium'
            : 'text-sky-300 font-medium'
        }
      >
        {session}
      </span>
    </div>
  );
}
