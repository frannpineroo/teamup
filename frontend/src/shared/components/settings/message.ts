/** The error text a settings block shows when a call fails. */
export const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not go through')
