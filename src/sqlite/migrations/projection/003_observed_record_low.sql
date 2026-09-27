-- 003: rename the persisted deal-signal kind `all_time_low` ->
-- `observed_record_low`, add the record verdict's own evidence columns, and
-- widen the CHECK constraint (#178).
--
-- Why: `all_time_low` asserted something about ALL TIME, but the archive is
-- ~30 days deep and analytics only ever sees a rolling 90-day window, so the
-- claim is STRUCTURALLY unearnable — not merely temporarily unsupported. The
-- honest verdict is record-scoped: the current effective price is strictly
-- below every earlier observed price for the same offer inside the evaluated
-- window, and the supporting prior observations span at least 14 days
-- (src/analytics.js RECORD_LOW_MIN_SPAN_DAYS). The row now carries the
-- evidence that verdict rests on instead of a bare configured floor:
--
--   observed_samples  number of prior observations compared against
--   observed_from     epoch ms of the earliest qualifying prior observation
--   observed_to       epoch ms of the current observation
--
-- A row that fails the new span gate keeps its `history_drop` verdict (or
-- drops out if it has no positive drop); it only loses the low label. All
-- 1,468 rows materialised before this migration already had >14 days of
-- support, so the gate removes zero rows on the current corpus.
--
-- The projection is destroy-and-rebuild, but the migration trail is preserved:
-- 001's CHECK and 002's columns are untouched, and this migration rebuilds the
-- table so the renamed kind is admitted. SQLite cannot ALTER a CHECK
-- constraint, hence the copy-and-rename.
CREATE TABLE deal_signals_new (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id           TEXT NOT NULL,
  context_id           INTEGER NOT NULL REFERENCES price_contexts(id),
  signal_kind          TEXT NOT NULL CHECK(signal_kind IN ('history_drop','observed_record_low','advertised_only')),
  calc_version         TEXT NOT NULL,
  baseline_window_days INTEGER NOT NULL,
  min_samples          INTEGER NOT NULL,
  price_policy         TEXT NOT NULL,
  reference_cents      INTEGER NOT NULL,
  regular_cents        INTEGER,
  promotion_data       TEXT,
  observed_samples     INTEGER,
  observed_from        INTEGER,
  observed_to          INTEGER,
  current_cents        INTEGER NOT NULL,
  drop_percent         REAL,
  calculated_at        INTEGER NOT NULL
);

INSERT INTO deal_signals_new (
  id, product_id, context_id, signal_kind, calc_version, baseline_window_days,
  min_samples, price_policy, reference_cents, regular_cents, promotion_data,
  current_cents, drop_percent, calculated_at
)
SELECT
  id, product_id, context_id,
  CASE signal_kind WHEN 'all_time_low' THEN 'observed_record_low' ELSE signal_kind END,
  calc_version, baseline_window_days, min_samples, price_policy, reference_cents,
  regular_cents, promotion_data, current_cents, drop_percent, calculated_at
FROM deal_signals;

DROP TABLE deal_signals;
ALTER TABLE deal_signals_new RENAME TO deal_signals;

CREATE INDEX IF NOT EXISTS idx_ds_product ON deal_signals(product_id, context_id);
