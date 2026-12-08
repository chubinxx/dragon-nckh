"""Prepare one additive SQL import, or insert demo rows through the configured REST API.

REST mode requires the tracking and demo-source migrations to be applied already.
No JPEG is made public by this importer; evidence stays in the local review folder.
"""
import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import re

REPO = Path(__file__).resolve().parents[1]
WORKSPACE = REPO.parents[1]


def load_rows(path):
    candidates = json.loads(path.read_text("utf-8"))
    rows = [item["row"] for item in candidates]
    for row in rows:
        if row.get("is_demo") is not True or row.get("dataset_name") != "Lan3_GPS":
            raise ValueError("This importer only accepts marked Lan3_GPS demo records")
        if row.get("location_status") != "approximate" or not row.get("user_id"):
            raise ValueError("Expected approximate positions and an existing demo owner")
        if row.get("gps_gap_s", 999) > 3:
            raise ValueError("Refusing a demo coordinate interpolated across more than 3 seconds")
    if len({r["id"] for r in rows}) != len(rows):
        raise ValueError("Duplicate observation IDs in export")
    return rows


def sql_import(rows):
    migrations = []
    for name in ["20261208_tracking_gps.sql", "20261208_video_gpx_demo.sql"]:
        text = (REPO / "supabase/migrations" / name).read_text("utf-8")
        migrations.append("\n".join(line for line in text.splitlines() if line.strip() not in {"BEGIN;", "COMMIT;"}))
    result = ["-- Lan3_GPS demo import; preserves existing data and ignores existing observation IDs.",
              "-- Photos remain local. image_url is NULL; the map can still display the observations.", "BEGIN;", *migrations]
    if rows:
        fields = list(rows[0])
        if not all(re.fullmatch(r"[a-z_][a-z0-9_]*", f) for f in fields):
            raise ValueError("Unsafe column name")
        payload = json.dumps(rows, ensure_ascii=False, allow_nan=False).replace("'", "''")
        result.append(f"INSERT INTO public.detections ({', '.join(fields)})\nSELECT {', '.join('r.' + f for f in fields)}\nFROM jsonb_populate_recordset(NULL::public.detections, '{payload}'::jsonb) AS r\nON CONFLICT (id) DO NOTHING;")
    result.extend(["SELECT source_video, class_name, count(*) AS observations FROM public.detections WHERE is_demo AND dataset_name = 'Lan3_GPS' GROUP BY source_video, class_name ORDER BY source_video, class_name;", "COMMIT;"])
    return "\n\n".join(result) + "\n"


BASE_FIELDS = ('id', 'class_name', 'confidence', 'latitude', 'longitude',
               'image_url', 'severity', 'user_id', 'created_at')


def rest_import(rows, env_file, base_schema=False):
    import requests
    from dotenv import dotenv_values
    env = dotenv_values(env_file)
    url, key = env.get("VITE_SUPABASE_URL"), env.get("VITE_SUPABASE_ANON_KEY")
    if not url or not key:
        raise ValueError("Missing Supabase URL/public key in the env file")
    session = requests.Session()
    session.headers.update({"apikey": key, "Authorization": "Bearer " + key})
    payload = [{key: row[key] for key in BASE_FIELDS} for row in rows] if base_schema else rows
    fields = sorted(set().union(*(row.keys() for row in payload))) if payload else ["id"]
    response = session.get(url + "/rest/v1/detections", params={"select": ",".join(fields), "limit": 0}, timeout=20)
    if not response.ok:
        raise RuntimeError(f"Migration/preflight failed ({response.status_code}): {response.text[:300]}. Run import_lan3_demo.sql in Supabase SQL Editor instead.")
    for owner in sorted({row["user_id"] for row in rows}):
        response = session.get(url + "/rest/v1/custom_users", params={"select": "id", "id": "eq." + owner}, timeout=20)
        response.raise_for_status()
        if not response.json():
            raise ValueError("The selected demo owner does not exist in this project")
    inserted = 0
    for start in range(0, len(payload), 100):
        response = session.post(url + "/rest/v1/detections", params={"on_conflict": "id"}, json=payload[start:start + 100],
                                headers={"Prefer": "resolution=ignore-duplicates,return=representation"}, timeout=30)
        response.raise_for_status()
        inserted += len(response.json())
    response = session.get(url + "/rest/v1/detections", params={
        "select": ",".join(fields), "id": "in.(" + ",".join(row['id'] for row in rows) + ")"}, timeout=20)
    response.raise_for_status()
    actual = {row['id']: row for row in response.json()}
    for row in payload:
        saved = actual.get(row['id'])
        if (saved is None
                or any(saved.get(key) != row[key] for key in ('user_id', 'class_name'))
                or any(not isinstance(saved.get(key), (int, float))
                       or not math.isclose(saved[key], row[key], rel_tol=0, abs_tol=1e-10)
                       for key in ('latitude', 'longitude', 'confidence'))):
            raise RuntimeError("Read-back verification failed for observation " + row['id'])
    return {"inserted": inserted, "already_present": len(rows) - inserted, "verified": len(actual),
            "project_url": url, "schema_mode": "base" if base_schema else "full",
            "row_ids": list(actual), "omitted_columns": sorted(set(rows[0]) - set(fields)) if rows else [],
            "imported_at": datetime.now(timezone.utc).isoformat(), "photos_uploaded": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidates", type=Path, default=WORKSPACE / "outputs/video-gps-demo/candidates.json")
    parser.add_argument("--env-file", type=Path, default=REPO / ".env")
    parser.add_argument("--upload", action="store_true", help="Write marked demo rows to Supabase after the schema preflight")
    parser.add_argument("--base-schema", action="store_true", help="Explicitly import only legacy map columns; keep provenance in the local export")
    args = parser.parse_args()
    rows = load_rows(args.candidates)
    destination = args.candidates.with_name("import_lan3_demo.sql")
    destination.write_text(sql_import(rows), "utf-8")
    print(f"Prepared {len(rows)} rows in {destination}")
    if args.upload:
        receipt = rest_import(rows, args.env_file, args.base_schema)
        args.candidates.with_name("db_import_receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2), "utf-8")
        print(json.dumps(receipt, ensure_ascii=False))


if __name__ == "__main__":
    main()
