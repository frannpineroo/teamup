/** Shared load/error state for bootstrap (7.1) and Git (7.2–7.3). */
export type LoadState =
  | { status: 'loading' }
  | { status: 'ready' }
  | { status: 'error'; message: string }
