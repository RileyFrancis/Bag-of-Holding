// ─── untyped.ts ───
// Reading data of unknown shape: saves, party nodes, anything parsed from JSON.

export type UnknownRecord = Record<string, unknown>;

// The value's fields to read from: an object as itself, anything else as empty.
// Reads match plain JS property access on the original for every named field.
export function asRecord(value: unknown): UnknownRecord {
  return typeof value === 'object' && value !== null ? (value as UnknownRecord) : {};
}

// Whether the value is a non-null object (arrays included), as `typeof === 'object'` tests.
export function isObjectLike(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}
