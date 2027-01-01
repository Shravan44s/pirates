/** Pages a login may return to. Only these, never an address taken from a link, so a login cannot send anyone elsewhere. */
export const RETURN_PATHS = ['/play', '/', '/account'] as const;
export type ReturnPath = (typeof RETURN_PATHS)[number];

/** The page to return to: `raw` when it is one of RETURN_PATHS exactly, otherwise /play. */
export const safeReturnPath = (raw: string | null | undefined): ReturnPath =>
  RETURN_PATHS.find((p) => p === raw) ?? '/play';
