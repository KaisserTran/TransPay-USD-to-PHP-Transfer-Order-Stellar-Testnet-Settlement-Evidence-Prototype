/**
 * ROLES (Phase 2). A sender creates and follows their own orders. An operator
 * works the simulated payout queue. One account has exactly one role; an
 * operator account cannot be created through the public sign-up route.
 */
export const USER_ROLES = ['sender', 'operator'] as const
export type UserRole = (typeof USER_ROLES)[number]

/** Cookie that carries the raw session token. Only its SHA-256 is stored. */
export const SESSION_COOKIE = 'tp_session'

export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
