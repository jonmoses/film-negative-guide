import { useEffect, useState } from "react";

/**
 * A time-remaining display that falls by 1000 each second between estimates.
 * A new estimate replaces it when lower, or when higher by at least 2000, so
 * the display does not jitter upward on small corrections.
 */
export function useCountdown(etaMs: number | null): number | null {
  const [shown, setShown] = useState<number | null>(etaMs);

  useEffect(() => {
    setShown((cur) => {
      if (etaMs === null) return null;
      if (cur === null || etaMs < cur || etaMs - cur >= 2000) return etaMs;
      return cur;
    });
  }, [etaMs]);

  useEffect(() => {
    if (shown === null) return;
    const t = setInterval(() => setShown((cur) => (cur === null ? null : Math.max(0, cur - 1000))), 1000);
    return () => clearInterval(t);
  }, [shown === null]); // eslint-disable-line react-hooks/exhaustive-deps

  return shown;
}
