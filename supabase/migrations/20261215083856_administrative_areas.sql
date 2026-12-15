-- Reference boundaries only. No network calls or coordinates sent to geocoders.
BEGIN;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
DO $$ BEGIN
  IF (SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='postgis') <> 'extensions' THEN
    RAISE EXCEPTION 'PostGIS must be reviewed in its existing schema before this migration.';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS roadguard_private.admin_areas (
  ward_code text PRIMARY KEY,
  ward_name text NOT NULL,
  province_code text NOT NULL,
  province_name text NOT NULL,
  boundary_version text NOT NULL,
  geom extensions.geometry(MultiPolygon,4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS roadguard_admin_areas_geom ON roadguard_private.admin_areas USING gist(geom);
ALTER TABLE roadguard_private.admin_areas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON roadguard_private.admin_areas FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS roadguard_private.admin_dataset (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  version text NOT NULL, sha256 text NOT NULL, imported_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE roadguard_private.admin_dataset ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON roadguard_private.admin_dataset FROM PUBLIC, anon, authenticated;
ALTER TABLE public.detections
  ADD COLUMN IF NOT EXISTS admin_province_code text,
  ADD COLUMN IF NOT EXISTS admin_province_name text,
  ADD COLUMN IF NOT EXISTS admin_ward_code text,
  ADD COLUMN IF NOT EXISTS admin_ward_name text,
  ADD COLUMN IF NOT EXISTS admin_boundary_version text,
  ADD COLUMN IF NOT EXISTS admin_assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS admin_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS address_detail text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS detections_admin_area_idx ON public.detections(admin_province_code,admin_ward_code,created_at DESC);

CREATE OR REPLACE FUNCTION roadguard_private.assign_administrative_area() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE point extensions.geometry; area roadguard_private.admin_areas; matches integer; version text;
BEGIN
  IF length(NEW.address_detail)>500 THEN RAISE EXCEPTION 'Mô tả địa chỉ tối đa 500 ký tự.'; END IF;
  -- Derived fields always belong to the DB, including when a client spoofs them.
  SELECT d.version INTO version FROM roadguard_private.admin_dataset d WHERE singleton;
  IF TG_OP='UPDATE' THEN
    IF (NEW.latitude,NEW.longitude,NEW.gps_accuracy_m,NEW.location_status,
        NEW.admin_province_code,NEW.admin_province_name,NEW.admin_ward_code,NEW.admin_ward_name,
        NEW.admin_boundary_version,NEW.admin_assigned_at,NEW.admin_status)
      IS NOT DISTINCT FROM
       (OLD.latitude,OLD.longitude,OLD.gps_accuracy_m,OLD.location_status,
        OLD.admin_province_code,OLD.admin_province_name,OLD.admin_ward_code,OLD.admin_ward_name,
        OLD.admin_boundary_version,OLD.admin_assigned_at,OLD.admin_status)
      AND OLD.admin_boundary_version IS NOT DISTINCT FROM version THEN RETURN NEW; END IF;
    IF (NEW.latitude,NEW.longitude) IS DISTINCT FROM (OLD.latitude,OLD.longitude) THEN
      NEW.address_detail := ''; -- A road description for the old point is stale.
    END IF;
  END IF;
  NEW.admin_province_code := NULL; NEW.admin_province_name := NULL;
  NEW.admin_ward_code := NULL; NEW.admin_ward_name := NULL;
  NEW.admin_boundary_version := version; NEW.admin_assigned_at := now();
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL OR NOT (NEW.latitude BETWEEN -90 AND 90)
    OR NOT (NEW.longitude BETWEEN -180 AND 180) OR (NEW.latitude=0 AND NEW.longitude=0) THEN
    NEW.admin_status := 'missing_coordinates'; RETURN NEW;
  END IF;
  IF version IS NULL THEN NEW.admin_status := 'pending'; RETURN NEW; END IF;
  point := extensions.st_setsrid(extensions.st_makepoint(NEW.longitude,NEW.latitude),4326);
  SELECT count(*) INTO matches FROM roadguard_private.admin_areas a
    WHERE extensions.st_covers(a.geom,point);
  IF matches=0 THEN NEW.admin_status := 'outside_coverage'; RETURN NEW; END IF;
  IF matches>1 THEN NEW.admin_status := 'ambiguous'; RETURN NEW; END IF;
  SELECT * INTO area FROM roadguard_private.admin_areas a WHERE extensions.st_covers(a.geom,point);
  NEW.admin_province_code := area.province_code; NEW.admin_province_name := area.province_name;
  NEW.admin_ward_code := area.ward_code; NEW.admin_ward_name := area.ward_name;
  NEW.admin_status := CASE WHEN extensions.st_dwithin(extensions.st_boundary(area.geom)::extensions.geography,
    point::extensions.geography, greatest(2, CASE WHEN NEW.location_status='verified' THEN 2 ELSE least(coalesce(NEW.gps_accuracy_m,15),100) END))
    THEN 'near_boundary' ELSE 'resolved' END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION roadguard_private.assign_administrative_area() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS roadguard_assign_admin_area ON public.detections;
CREATE TRIGGER roadguard_assign_admin_area BEFORE INSERT OR UPDATE ON public.detections
FOR EACH ROW EXECUTE FUNCTION roadguard_private.assign_administrative_area();
COMMENT ON COLUMN public.detections.admin_status IS 'Reference polygon lookup for observed coordinates, not a surveyed defect position or a legal boundary determination.';
NOTIFY pgrst, 'reload schema';
COMMIT;
