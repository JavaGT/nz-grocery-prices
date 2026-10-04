// One authority for reading SQLite JSON text columns (#252). Projection
// columns (`comparative`, `promotion_data`, `source_data`, snapshot blobs)
// arrive as text written by collectors and older builds we do not control;
// one malformed value must cost its field, never the whole request or
// rebuild (#180/#187).
//
// - `fallback` replaces null/undefined input and parse failures alike. It
//   defaults to null; an explicit `fallback: undefined` is honored as
//   undefined (read by key presence — a destructuring default would collapse
//   it back to null).
// - `coerce` re-checks the PARSED shape (e.g. "must be an object/array") and
//   returns the replacement when the shape is wrong.
// - `onError` observes parse failures (the rebuild uses it for its error
//   summary); it does not change the result.
//
// Non-string input passes through unchanged — callers and tests hand in
// shaped objects. Empty string is NOT shortcut: it flows to JSON.parse and
// fails, so failure-reporting callers see it like any other malformed value.
//
// Deliberately wider than either pre-image (`!value` null-check /
// JSON.parse(anything)): only null/undefined count as absent, and non-strings
// return uncoerced. Both differences are unreachable through SQLite TEXT
// affinity, and every call site re-filters its result.
export function parseJsonColumn(value, opts = {}) {
  const { coerce, onError } = opts;
  const fallback = Object.hasOwn(opts, 'fallback') ? opts.fallback : null;
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    const parsed = JSON.parse(value);
    return coerce ? coerce(parsed) : parsed;
  } catch (err) {
    onError?.(err);
    return fallback;
  }
}
