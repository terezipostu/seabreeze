-- Phase 3.1: read-only catalog audit. Run the complete block in Supabase SQL Editor.
-- No data rows, credentials, query texts, schema changes or maintenance commands.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';

SELECT schemaname, relname AS table_name,
       n_live_tup AS estimated_live_rows, n_dead_tup AS estimated_dead_rows,
       seq_scan, idx_scan, last_analyze, last_autoanalyze,
       pg_total_relation_size(relid) AS total_bytes,
       pg_indexes_size(relid) AS index_bytes
FROM pg_stat_user_tables
WHERE schemaname = 'public'
  AND relname IN ('records','record_lines','scale_readings','receipt_prints',
    'record_versions','sessions','users','user_devices','correction_requests',
    'activity_log','bot_requests','bot_drafts','bot_media','bot_outbox',
    'warehouse_cargo','warehouse_cargo_records','warehouse_cargo_history',
    'hauling_receipts','hauling_shifts','hauling_cards','sync_conflicts')
ORDER BY total_bytes DESC, table_name;

SELECT s.relname AS table_name, s.indexrelname AS index_name,
       s.idx_scan, pg_relation_size(s.indexrelid) AS index_bytes,
       i.indisvalid AS valid, i.indisready AS ready, i.indisunique AS unique_index,
       pg_get_indexdef(s.indexrelid) AS definition
FROM pg_stat_user_indexes s
JOIN pg_index i ON i.indexrelid = s.indexrelid
WHERE s.schemaname = 'public'
  AND s.relname IN ('records','record_lines','sessions','user_devices',
    'correction_requests','activity_log','bot_requests','bot_drafts','bot_media',
    'bot_outbox','warehouse_cargo','hauling_receipts','hauling_shifts')
ORDER BY s.relname, s.indexrelname;

ROLLBACK;
