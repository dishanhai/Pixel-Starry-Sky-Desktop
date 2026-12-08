const normalize = (plan: string | null | undefined): string => plan?.trim().toLowerCase() ?? ''

/** PixelSky's limit for an inline Dot draft, in UTF-16 code units. */
export const DOT_TEXT_LIMIT = 100_000

export const isChatGptProPlan = (plan: string | null | undefined): boolean =>
  ['pro', 'prolite', 'promax'].includes(normalize(plan))

/** Let eligible subscriptions discover Dot; the service decides actual account access. */
export const supportsChatGptDot = (plan: string | null | undefined): boolean =>
  normalize(plan) === 'plus' || isChatGptProPlan(plan)
