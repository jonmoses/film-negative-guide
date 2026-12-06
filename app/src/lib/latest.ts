// Runs `fn` at most once at a time. While a call is in flight, only the most
// recent arguments are kept and run next, so the last result delivered to
// `onResult` is always for the last arguments passed. A rejected call delivers
// nothing and the queue carries on.
export function latestOnly<A extends unknown[], R>(
  fn: (...a: A) => Promise<R>,
  onResult: (r: R) => void,
): (...a: A) => void {
  let running = false;
  let pending: A | null = null;

  const run = (args: A) => {
    running = true;
    let p: Promise<R>;
    try {
      p = fn(...args);
    } catch (e) {
      p = Promise.reject(e);
    }
    p.then(
      (r) => onResult(r),
      () => {},
    ).finally(() => {
      running = false;
      if (pending) {
        const next = pending;
        pending = null;
        run(next);
      }
    });
  };

  return (...args: A) => {
    if (running) pending = args;
    else run(args);
  };
}
