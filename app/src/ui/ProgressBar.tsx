export function ProgressBar({ fraction }: { fraction: number }) {
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return (
    <div className="pb" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(f * 100)}>
      <i style={{ width: `${f * 100}%` }} />
    </div>
  );
}
