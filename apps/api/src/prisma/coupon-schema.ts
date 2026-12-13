/** Current Hub Supabase project (Singapore). Not a secret. */
export const HUB_PROJECT_REF = 'ugtwqpfqnvbdcgvkftht';

/**
 * Hub projects whose coupon tables live in schema coupon.
 * Singapore is current. Seoul stays accepted until DATABASE_URL cutover finishes.
 * Not secrets.
 */
export const HUB_PROJECT_REFS = [HUB_PROJECT_REF, 'aozoakeghslgnhdegdyr'] as const;

export type HubProjectRef = (typeof HUB_PROJECT_REFS)[number];

/** Pooler roles on a Hub project: postgres.<ref> or the scoped coupon_app.<ref> role. */
export const HUB_DATABASE_ROLES = ['postgres', 'coupon_app'] as const;

export type HubDatabaseRole = (typeof HUB_DATABASE_ROLES)[number];

/** Coupon tables live here. Hub tables stay in public. DM-CK stays in dmck. */
export const COUPON_SCHEMA = 'coupon';

/**
 * coupon is first so unqualified tables resolve there.
 * public stays second so the ltree type resolves when that extension
 * already lives in public. Quoted PascalCase coupon tables do not match
 * hub tables in public.
 */
export const COUPON_SEARCH_PATH = '"coupon", "public"';

export function isHubProjectRef(ref: string): ref is HubProjectRef {
  return (HUB_PROJECT_REFS as readonly string[]).includes(ref.trim().toLowerCase());
}

/** True for postgres.<ref> and coupon_app.<ref> when ref is a Hub project. */
export function isHubDatabaseUser(user: string): boolean {
  const dot = user.indexOf('.');
  if (dot <= 0 || dot !== user.lastIndexOf('.')) return false;
  const role = user.slice(0, dot);
  const ref = user.slice(dot + 1);
  return (HUB_DATABASE_ROLES as readonly string[]).includes(role) && isHubProjectRef(ref);
}

/**
 * True when a Postgres URL is a Hub project.
 * The ref is in the direct host (db.<ref>.supabase.co) or the pooler user
 * (postgres.<ref> or coupon_app.<ref>). Other databases, including the previous
 * coupon database, stay false.
 */
export function isHubProjectDatabaseUrl(url: string | undefined | null): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed === '') return false;
  return HUB_PROJECT_REFS.some((ref) => trimmed.includes(ref));
}

/** `coupon` on a Hub project. `public` on the previous database and local Postgres. */
export function databaseSchema(url: string | undefined | null): 'coupon' | 'public' {
  return isHubProjectDatabaseUrl(url) ? 'coupon' : 'public';
}
