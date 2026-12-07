/** True in development builds only: shows the engine's tuning controls and readouts. */
export const internals = (): boolean => import.meta.env.DEV;
