-- Eco Calls v1 — Zero-Trust Production Security Lockdown
-- Run in Supabase SQL Editor. Re-running is safe (idempotent).
-- Result: `PUBLIC`, `anon`, and `authenticated` get strictly READ-ONLY (SELECT) access.
-- All INSERT / UPDATE / DELETE / Storage writes happen strictly inside `eco-sync` (service_role)
-- after verifying Arc Testnet RPC receipts or EIP-191 admin/session signatures.

-- 1. Data Integrity Constraints (idempotency + zero duplicate bets/txs)
ALTER TABLE public.bets
  DROP CONSTRAINT IF EXISTS bets_prediction_wallet_unique;
ALTER TABLE public.bets
  ADD CONSTRAINT bets_prediction_wallet_unique UNIQUE (prediction_id, wallet_address);

CREATE UNIQUE INDEX IF NOT EXISTS wallet_transactions_tx_type_wallet_uidx
  ON public.wallet_transactions (tx_hash, type, wallet_address)
  WHERE tx_hash IS NOT NULL AND tx_hash LIKE '0x%';

-- Query performance indexes for profile history & resolver logs
CREATE INDEX IF NOT EXISTS bets_wallet_created_idx
  ON public.bets (wallet_address, created_at DESC);

CREATE INDEX IF NOT EXISTS wallet_transactions_wallet_created_idx
  ON public.wallet_transactions (wallet_address, created_at DESC);

CREATE INDEX IF NOT EXISTS x_monitor_logs_pred_checked_idx
  ON public.x_monitor_logs (prediction_id, checked_at DESC);

-- 2. Enforce Postgres least-privilege: revoke all write/DDL/TRUNCATE privileges from PUBLIC, anon, authenticated
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- Keep SELECT-only on public tables for fast UI reads
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.predictions_display, public.bets, public.leaderboard,
                public.profiles, public.templates, public.wallet_transactions,
                public.x_monitor_logs TO anon, authenticated;

-- 3. Drop any open anon write policies
DROP POLICY IF EXISTS anon_insert ON public.predictions_display;
DROP POLICY IF EXISTS anon_update ON public.predictions_display;
DROP POLICY IF EXISTS anon_delete ON public.predictions_display;

DROP POLICY IF EXISTS anon_insert ON public.bets;
DROP POLICY IF EXISTS anon_update ON public.bets;
DROP POLICY IF EXISTS anon_delete ON public.bets;

DROP POLICY IF EXISTS anon_insert ON public.leaderboard;
DROP POLICY IF EXISTS anon_update ON public.leaderboard;

DROP POLICY IF EXISTS anon_insert ON public.profiles;
DROP POLICY IF EXISTS anon_update ON public.profiles;

DROP POLICY IF EXISTS anon_insert ON public.wallet_transactions;

DROP POLICY IF EXISTS anon_insert ON public.templates;
DROP POLICY IF EXISTS anon_delete ON public.templates;

-- 4. Lock down Storage writes so anonymous users cannot upload/overwrite/delete bucket objects
DROP POLICY IF EXISTS "Public Upload"  ON storage.objects;
DROP POLICY IF EXISTS "Public Insert"  ON storage.objects;
DROP POLICY IF EXISTS "Public Update"  ON storage.objects;
DROP POLICY IF EXISTS "Public Delete"  ON storage.objects;
DROP POLICY IF EXISTS "Allow public uploads" ON storage.objects;
DROP POLICY IF EXISTS "Allow anon uploads"   ON storage.objects;

-- Keep a single public READ policy for banners & avatars
DROP POLICY IF EXISTS "Public Access" ON storage.objects;
DROP POLICY IF EXISTS "Public Read Banners & Avatars" ON storage.objects;
CREATE POLICY "Public Read Banners & Avatars"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id = ANY (ARRAY['banners', 'avatars']));

-- 5. Global API Rate Limiting (used exclusively by `eco-sync` via service_role)
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL DEFAULT 1,
  window_start timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.api_rate_limits FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key text,
  p_limit integer DEFAULT 15,
  p_window_seconds integer DEFAULT 60
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  curr_time timestamptz := clock_timestamp();
  v_count integer;
BEGIN
  IF random() < 0.05 THEN
    DELETE FROM public.api_rate_limits
    WHERE window_start < curr_time - interval '1 hour';
  END IF;

  INSERT INTO public.api_rate_limits (key, count, window_start)
  VALUES (p_key, 1, curr_time)
  ON CONFLICT (key) DO UPDATE
    SET
      count = CASE
        WHEN public.api_rate_limits.window_start + make_interval(secs => p_window_seconds) <= curr_time THEN 1
        ELSE public.api_rate_limits.count + 1
      END,
      window_start = CASE
        WHEN public.api_rate_limits.window_start + make_interval(secs => p_window_seconds) <= curr_time THEN curr_time
        ELSE public.api_rate_limits.window_start
      END
  RETURNING count INTO v_count;

  RETURN v_count <= p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;

-- 6. Enable Realtime broadcast on predictions_display for live UI market & pool updates
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'predictions_display'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.predictions_display;
  END IF;
END
$$;
