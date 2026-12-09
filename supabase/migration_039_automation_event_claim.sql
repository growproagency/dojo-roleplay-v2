-- Migration 039: Process each HighLevel payment once
-- n8n retries the payment webhook, so the backend claims an event per
-- (source, external_id) before doing any work. A processed payment is never
-- applied or emailed twice; a failed or stalled one can be claimed again.

ALTER TABLE automation_events
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 1;

-- Earlier versions inserted a row per call, so a retried payment may have
-- duplicates. Keep the newest row's external_id and rename the rest, keeping
-- them for audit, so the unique index below can be built.
UPDATE automation_events e
SET external_id = LEFT(e.external_id || ':dup:' || e.id, 255)
WHERE e.external_id IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM automation_events newer
    WHERE newer.source = e.source
      AND newer.external_id = e.external_id
      AND newer.id > e.id
  );

DROP INDEX IF EXISTS idx_automation_events_external;
CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_events_external
  ON automation_events(source, external_id)
  WHERE external_id IS NOT NULL;

-- Returns the event id and 'claimed', or 'processed' / 'busy' with a null id.
-- 'busy' means another call is working on it (claimed under five minutes ago).
CREATE OR REPLACE FUNCTION claim_automation_event(
  p_source TEXT, p_event_type TEXT, p_external_id TEXT, p_payload JSONB
)
RETURNS TABLE (event_id INTEGER, outcome TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  claimed_id INTEGER;
  current_status TEXT;
BEGIN
  INSERT INTO automation_events (source, event_type, external_id, payload, status)
  VALUES (p_source, p_event_type, p_external_id, COALESCE(p_payload, '{}'::jsonb), 'received')
  ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL DO UPDATE
    SET status = 'received',
        attempts = automation_events.attempts + 1,
        payload = EXCLUDED.payload,
        error_message = NULL,
        updated_at = NOW()
    WHERE automation_events.status = 'failed'
       OR (automation_events.status = 'received' AND automation_events.updated_at < NOW() - INTERVAL '5 minutes')
  RETURNING id INTO claimed_id;

  IF claimed_id IS NOT NULL THEN
    RETURN QUERY SELECT claimed_id, 'claimed'::TEXT;
    RETURN;
  END IF;

  SELECT status INTO current_status FROM automation_events
  WHERE source = p_source AND external_id = p_external_id;

  RETURN QUERY SELECT NULL::INTEGER,
    CASE WHEN current_status = 'processed' THEN 'processed' ELSE 'busy' END;
END;
$$;

REVOKE ALL ON FUNCTION claim_automation_event(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_automation_event(TEXT, TEXT, TEXT, JSONB) TO service_role;
