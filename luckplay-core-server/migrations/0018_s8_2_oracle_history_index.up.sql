-- 0018_s8_2_oracle_history_index.up.sql
-- S8.2: Add composite index on br_oracle_observations(sku_id, observed_at DESC, id DESC)
-- so SKU price history chart & reverse-chronological paged logs use bounded range scans with zero filesort.

CREATE INDEX idx_br_oracle_obs_sku_obs_id
    ON br_oracle_observations (sku_id, observed_at DESC, id DESC);
