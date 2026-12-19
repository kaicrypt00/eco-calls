-- Eco Calls — Reliable 5-Minute Resolver Dispatch via Supabase pg_cron + pg_net + Vault
-- Triggers GitHub Actions `workflow_dispatch` on `kaicrypt00/eco-calls` (`main`) every 5 minutes
-- so peak-hour GitHub cron delays never skip or stall resolver checks.
--
-- Prerequisites:
--   1. Create a fine-grained GitHub PAT scoped strictly to `kaicrypt00/eco-calls`
--      with permission: Actions -> Read and write.
--   2. Store it in Supabase Vault (one-time; NEVER hardcode a token in SQL/cron jobs):
--        SELECT vault.create_secret('<YOUR_FINE_GRAINED_GITHUB_PAT>', 'github_actions_pat', 'GitHub Actions workflow_dispatch PAT for Eco Calls resolvers');
--      (To rotate later: UPDATE vault.secrets SET secret = '<NEW_PAT>' WHERE name = 'github_actions_pat';)
--   3. Run this file in Supabase SQL Editor (or apply via Supabase MCP). Safe to re-run (idempotent).

-- 1. Enable required extensions (pg_net in extensions schema to avoid extension_in_public lint)
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS supabase_vault;

-- 2. Private internal schema (never exposed via PostgREST / Data API)
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- 3. Dispatch helper reading the PAT securely from Supabase Vault
CREATE OR REPLACE FUNCTION private.dispatch_github_workflow(workflow_file text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = private, extensions, net, vault, pg_temp
AS $$
DECLARE
  v_pat text;
  v_url text;
  v_req_id bigint;
BEGIN
  IF workflow_file NOT IN ('x-resolver.yml', 'ecosystem-resolver.yml') THEN
    RAISE EXCEPTION 'Unsupported workflow_file: %', workflow_file;
  END IF;

  SELECT decrypted_secret
    INTO v_pat
    FROM vault.decrypted_secrets
   WHERE name = 'github_actions_pat'
   LIMIT 1;

  IF v_pat IS NULL OR length(trim(v_pat)) = 0 THEN
    RAISE NOTICE 'Skipping GitHub workflow_dispatch for %: Vault secret "github_actions_pat" not configured.', workflow_file;
    RETURN NULL;
  END IF;

  v_url := 'https://api.github.com/repos/kaicrypt00/eco-calls/actions/workflows/' || workflow_file || '/dispatches';

  SELECT net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'Authorization', 'Bearer ' || trim(v_pat),
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'EcoCalls-Supabase-Cron/1.0',
      'Content-Type', 'application/json'
    ),
    body := '{"ref":"main"}'::jsonb,
    timeout_milliseconds := 5000
  ) INTO v_req_id;

  RETURN v_req_id;
END;
$$;

REVOKE ALL ON FUNCTION private.dispatch_github_workflow(text) FROM PUBLIC, anon, authenticated;

-- 4. Schedule both resolvers every 5 minutes (cron.schedule updates existing job names idempotently)
SELECT cron.schedule(
  'eco-x-resolver-5m',
  '*/5 * * * *',
  $$SELECT private.dispatch_github_workflow('x-resolver.yml');$$
);

SELECT cron.schedule(
  'eco-ecosystem-resolver-5m',
  '*/5 * * * *',
  $$SELECT private.dispatch_github_workflow('ecosystem-resolver.yml');$$
);

-- Verification queries:
--   SELECT jobid, jobname, schedule, active FROM cron.job WHERE jobname LIKE 'eco-%';
--   SELECT jobid, status, return_message, start_time FROM cron.job_run_details ORDER BY start_time DESC LIMIT 10;
--   SELECT id, status_code, error_msg, created FROM net._http_response ORDER BY created DESC LIMIT 10;
