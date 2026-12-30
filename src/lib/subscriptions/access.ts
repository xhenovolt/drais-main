import { canAny, type GateSession } from '@/lib/rbac/fallback';

/** Who in a school may see its bills and pay for the subscription: the people who run it. */
export const mayPaySubscription = (s: GateSession): Promise<boolean> => canAny(s, ['subscription.manage'], ['admin', 'headteacher', 'director', 'bursar']);
