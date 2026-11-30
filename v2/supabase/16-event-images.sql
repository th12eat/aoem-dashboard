-- ============================================================================
-- 16-event-images.sql — Storage bucket for live per-event images (spawn shots)
-- ============================================================================
-- Behemoth's Attack-Defense invasion windows can carry a SPAWN SCREENSHOT the
-- strategist uploads during the event, for players to read. These are LIVE-ONLY:
-- once an occurrence is marked Complete the app deletes the file (the coord /
-- date / time stay in history, the transient image does not). We store the
-- image in a Supabase Storage bucket rather than a hosted URL.
--
-- Bucket: `event-images`, PUBLIC read (the dashboard is a public, anon site).
-- Path convention: `<occurrenceId>/<phase>.<ext>` (phase = attack | defense).
-- Policies: anyone (anon + authenticated) may READ; only authenticated users
-- (our admins — write access is already gated by dashboard_access elsewhere)
-- may INSERT / UPDATE / DELETE within this bucket.
--
-- Free tier covers this comfortably (1 GB storage; a screenshot is a few
-- hundred KB and only a couple live at any time). Idempotent: ON CONFLICT +
-- DROP POLICY IF EXISTS. Paste + Run in the Supabase SQL editor.
-- ============================================================================

BEGIN;

-- Create the public bucket (id = name). public=true lets getPublicUrl() serve
-- the image to anonymous dashboard visitors without a signed URL.
INSERT INTO storage.buckets (id, name, public)
VALUES ('event-images', 'event-images', true)
ON CONFLICT (id) DO UPDATE SET public = true;

-- READ — anyone may read objects in this bucket (public dashboard).
DROP POLICY IF EXISTS "event-images public read" ON storage.objects;
CREATE POLICY "event-images public read"
  ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'event-images');

-- INSERT — only signed-in (admin) users may upload.
DROP POLICY IF EXISTS "event-images admin insert" ON storage.objects;
CREATE POLICY "event-images admin insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'event-images');

-- UPDATE — only signed-in users may overwrite (upsert on re-upload).
DROP POLICY IF EXISTS "event-images admin update" ON storage.objects;
CREATE POLICY "event-images admin update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'event-images')
  WITH CHECK (bucket_id = 'event-images');

-- DELETE — only signed-in users may delete (cleanup on occurrence complete).
DROP POLICY IF EXISTS "event-images admin delete" ON storage.objects;
CREATE POLICY "event-images admin delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'event-images');

COMMIT;
