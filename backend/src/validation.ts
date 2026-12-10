/**
 * Shape check for ids that come from the outside (URL params) before they reach SQL.
 * A malformed id would make Postgres throw "invalid input syntax for type uuid"; checking
 * first turns it into a normal "not found". Accepts any 8-4-4-4-12 hex id, like Postgres.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
