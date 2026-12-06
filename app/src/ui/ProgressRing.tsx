import type { ReactNode } from "react";

const clamp01 = (f: number) => (Number.isFinite(f) ? Math.min(1, Math.max(0, f)) : 0);

export function ProgressRing({ fraction, size = 160, children }: { fraction: number; size?: number; children?: ReactNode }) {
  const f = clamp01(fraction);
  return (
    <div
      className="ring"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(f * 100)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle className="bg" cx="18" cy="18" r="16" pathLength={100} />
        <circle className="fg" cx="18" cy="18" r="16" pathLength={100} strokeDashoffset={100 - f * 100} />
      </svg>
      {children !== undefined && <div className="inner">{children}</div>}
    </div>
  );
}
