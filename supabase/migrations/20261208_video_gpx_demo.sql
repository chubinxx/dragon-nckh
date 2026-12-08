-- Source/provenance fields for reviewed offline video + GPX demo imports.
-- Apply after 20261208_tracking_gps.sql. No tables or existing rows are deleted.
BEGIN;
ALTER TABLE public.detections
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS dataset_name text,
  ADD COLUMN IF NOT EXISTS source_video text,
  ADD COLUMN IF NOT EXISTS source_video_sha256 text,
  ADD COLUMN IF NOT EXISTS source_frame_index bigint,
  ADD COLUMN IF NOT EXISTS source_frame_time_s double precision,
  ADD COLUMN IF NOT EXISTS gps_source_file text,
  ADD COLUMN IF NOT EXISTS gps_method text,
  ADD COLUMN IF NOT EXISTS gps_gap_s double precision,
  ADD COLUMN IF NOT EXISTS gps_left_time timestamptz,
  ADD COLUMN IF NOT EXISTS gps_right_time timestamptz,
  ADD COLUMN IF NOT EXISTS time_sync_note text;
CREATE INDEX IF NOT EXISTS detections_demo_source_idx
  ON public.detections (dataset_name, source_video) WHERE is_demo;
COMMENT ON COLUMN public.detections.gps_gap_s IS
  'Seconds between GPX samples used for interpolation. NOT a position accuracy in meters.';
COMMIT;
