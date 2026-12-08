-- Additive migration: preserves existing detections/users/storage.
-- Apply in the project's Supabase SQL editor after reviewing the target project.
BEGIN;
ALTER TABLE public.detections
  ADD COLUMN IF NOT EXISTS session_id uuid,
  ADD COLUMN IF NOT EXISTS track_id text,
  ADD COLUMN IF NOT EXISTS bbox jsonb,
  ADD COLUMN IF NOT EXISTS frame_width integer,
  ADD COLUMN IF NOT EXISTS frame_height integer,
  ADD COLUMN IF NOT EXISTS camera_latitude double precision,
  ADD COLUMN IF NOT EXISTS camera_longitude double precision,
  ADD COLUMN IF NOT EXISTS gps_accuracy_m double precision,
  ADD COLUMN IF NOT EXISTS gps_age_ms integer,
  ADD COLUMN IF NOT EXISTS gps_timestamp timestamptz,
  ADD COLUMN IF NOT EXISTS captured_at timestamptz,
  ADD COLUMN IF NOT EXISTS speed_mps double precision,
  ADD COLUMN IF NOT EXISTS heading_deg double precision,
  ADD COLUMN IF NOT EXISTS observation_count integer,
  ADD COLUMN IF NOT EXISTS model_version text,
  ADD COLUMN IF NOT EXISTS location_source text DEFAULT 'camera_gps',
  ADD COLUMN IF NOT EXISTS location_status text DEFAULT 'approximate',
  ADD COLUMN IF NOT EXISTS location_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS location_verified_by uuid;

CREATE UNIQUE INDEX IF NOT EXISTS detections_session_track_unique
  ON public.detections (session_id, track_id);
CREATE INDEX IF NOT EXISTS detections_capture_location_idx
  ON public.detections (captured_at DESC, latitude, longitude);
COMMENT ON COLUMN public.detections.gps_accuracy_m IS
  'Device reported horizontal accuracy, NOT total accuracy of the road defect location.';
COMMENT ON COLUMN public.detections.location_source IS
  'camera_gps: device position at capture; manual: position confirmed on map.';
-- Map reloads on entry/edits and offers manual refresh; no image polling needed.
COMMIT;
