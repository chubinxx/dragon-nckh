"""Audit original MOV + GPX pairs and build reproducible road-damage demo rows.

GPS is a camera-position estimate, never a surveyed road-defect coordinate.
No network writes happen unless the separate import script is explicitly run.
"""
import argparse
import base64
from bisect import bisect_left
from collections import Counter
import csv
from datetime import datetime, timedelta, timezone
import hashlib
import html
import json
import math
from pathlib import Path
import subprocess
import sys
import uuid
import xml.etree.ElementTree as ET

REPO = Path(__file__).resolve().parents[1]
WORKSPACE = REPO.parents[1]


def timestamp(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("A timestamp must include its timezone")
    return parsed.astimezone(timezone.utc)


def iso(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_gpx(path):
    points = []
    root = ET.parse(path).getroot()
    for segment_id, segment in enumerate(root.findall(".//{*}trkseg")):
        previous = None
        for point in segment.findall("{*}trkpt"):
            when = point.find("{*}time")
            if when is None:
                raise ValueError(f"Missing GPS time in {path}")
            latitude, longitude = float(point.attrib["lat"]), float(point.attrib["lon"])
            if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                raise ValueError("Invalid GPX coordinates")
            sample = {"time": timestamp(when.text), "latitude": latitude,
                      "longitude": longitude, "segment": segment_id}
            if previous and sample["time"] <= previous:
                raise ValueError(f"GPS timestamps are not strictly increasing in {path}")
            previous = sample["time"]
            points.append(sample)
    points.sort(key=lambda p: p["time"])
    if len({p["time"] for p in points}) != len(points):
        raise ValueError("Ambiguous GPS timestamps across segments")
    if not points:
        raise ValueError(f"No GPS samples in {path}")
    return points


def position_at(points, when, max_gap=3.0):
    times = [p["time"] for p in points]
    index = bisect_left(times, when)
    if index < len(points) and points[index]["time"] == when:
        point = points[index]
        return {"latitude": point["latitude"], "longitude": point["longitude"],
                "method": "sample", "gap_s": 0.0, "left_time": iso(when),
                "right_time": iso(when), "age_ms": 0}
    if index == 0 or index == len(points):
        return None  # Never extrapolate beyond recorded GPS.
    left, right = points[index - 1], points[index]
    gap = (right["time"] - left["time"]).total_seconds()
    if left["segment"] != right["segment"] or not 0 < gap <= max_gap:
        return None
    fraction = (when - left["time"]).total_seconds() / gap
    return {"latitude": left["latitude"] + fraction * (right["latitude"] - left["latitude"]),
            "longitude": left["longitude"] + fraction * (right["longitude"] - left["longitude"]),
            "method": "linear_interpolation", "gap_s": gap,
            "left_time": iso(left["time"]), "right_time": iso(right["time"]),
            "age_ms": round((when - left["time"]).total_seconds() * 1000)}


def probe_video(path, points, max_gap, offset=0):
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path),
    ], encoding="utf-8"))
    tags = probe["format"].get("tags", {})
    apple_time = tags.get("com.apple.quicktime.creationdate")
    container_time = tags.get("creation_time")
    if not apple_time and not container_time:
        raise ValueError(f"No recording timestamp in {path}; provide an explicit anchor")
    start = timestamp(apple_time or container_time) + timedelta(seconds=offset)
    duration = float(probe["format"]["duration"])
    end = start + timedelta(seconds=duration)
    valid = []
    gaps = []
    for left, right in zip(points, points[1:]):
        gap = (right["time"] - left["time"]).total_seconds()
        gaps.append(gap)
        if left["segment"] == right["segment"] and 0 < gap <= max_gap:
            a = max(0, (left["time"] - start).total_seconds())
            b = min(duration, (right["time"] - start).total_seconds())
            if b > a:
                valid.append([a, b])
    coverage = sum(b - a for a, b in valid)
    difference = abs((timestamp(apple_time) - timestamp(container_time)).total_seconds()) if apple_time and container_time else None
    stream = next(s for s in probe["streams"] if s["codec_type"] == "video")
    return {"video": path.name, "gpx": path.stem + ".gpx", "duration_s": duration,
            "start_utc": iso(start), "start_source": "com.apple.quicktime.creationdate" if apple_time else "creation_time",
            "offset_s": offset, "creation_tag_difference_s": difference,
            "width_encoded": stream["width"], "height_encoded": stream["height"],
            "rotation_deg": next((s.get("rotation") for s in stream.get("side_data_list", []) if "rotation" in s), 0),
            "gps_point_count": len(points), "gps_points_in_video": sum(start <= p["time"] <= end for p in points),
            "max_gpx_gap_s": max(gaps, default=0), "coverage_s": coverage,
            "coverage_percent": round(100 * coverage / duration, 2), "valid_intervals_s": valid,
            "gps_offsets_s": [(p["time"] - start).total_seconds() for p in points],
            "video_sha256": sha256(path), "gpx_sha256": sha256(path.parent / "GPS" / (path.stem + ".gpx")),
            "warnings": (["Recording metadata tags disagree; review time anchor (GPS points are not shifted automatically)."] if difference else [])
            + ["GPX does not provide horizontal accuracy in meters; gps_accuracy_m remains NULL."]}


def csv_file(path, rows, fields=None):
    if not fields:
        fields = list(rows[0]) if rows else []
    with Path(path).open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def build_candidates(video, audit, points, detector, model_hash, output, fps, threshold, max_gap, user_id):
    import cv2
    from PIL import Image
    start = timestamp(audit["start_utc"])
    config = f"{model_hash}:{fps}:{threshold}:{max_gap}:nearfield0.7:hits2"
    session = str(uuid.uuid5(uuid.NAMESPACE_URL, f"Lan3_GPS:{audit['video_sha256']}:{config}"))
    cap = cv2.VideoCapture(str(video))  # FFmpeg/OpenCV applies the MOV display rotation.
    if not cap.isOpened():
        raise ValueError(f"Cannot decode {video}")
    next_time = 0.0
    frame_index = -1
    samples = []
    best = {}
    local_ids = {}
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            frame_index += 1
            seconds = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
            if not math.isfinite(seconds) or seconds < 0:
                raise ValueError("Decoder did not provide valid presentation timestamps")
            if seconds + 1e-6 < next_time:
                continue
            next_time += 1 / fps
            when = start + timedelta(seconds=seconds)
            gps = position_at(points, when, max_gap)
            frame_record = {"video": video.name, "frame_index": frame_index, "video_time_s": round(seconds, 6),
                            "captured_at": iso(when), "gps_valid": bool(gps),
                            "latitude": gps["latitude"] if gps else None, "longitude": gps["longitude"] if gps else None,
                            "gps_method": gps["method"] if gps else "unavailable", "gps_gap_s": gps["gap_s"] if gps else None}
            samples.append(frame_record)
            if audit["coverage_s"] == 0:
                continue
            scale = min(1, 1024 / max(frame.shape[:2]))
            if scale < 1:
                frame = cv2.resize(frame, (round(frame.shape[1] * scale), round(frame.shape[0] * scale)))
            result = detector.infer(Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)), threshold)
            parsed = detector.format_result(result, session, round(when.timestamp() * 1000), threshold)
            for detection in parsed["detections"]:
                track = detection["track_id"]
                if track not in local_ids:
                    local_ids[track] = len(local_ids) + 1
                if not gps or detection["observations"] < 2 or detection["bbox"]["y2"] / frame.shape[0] < 0.7:
                    continue
                score = (detection["bbox"]["y2"] / frame.shape[0], detection["confidence"])
                if track in best and score <= best[track]["score"]:
                    continue
                stable_track = f"offline-{local_ids[track]}"
                record_id = str(uuid.uuid5(uuid.UUID(session), stable_track))
                image_name = f"{video.stem}_{record_id}.jpg"
                row = {
                    "id": record_id, "user_id": user_id, "session_id": session, "track_id": stable_track,
                    "class_name": detection["class_name"], "confidence": detection["confidence"],
                    "latitude": gps["latitude"], "longitude": gps["longitude"],
                    "camera_latitude": gps["latitude"], "camera_longitude": gps["longitude"],
                    "gps_accuracy_m": None, "gps_age_ms": gps["age_ms"], "gps_timestamp": gps["left_time"],
                    "captured_at": iso(when), "created_at": iso(when),
                    "bbox": detection["bbox"], "frame_width": frame.shape[1], "frame_height": frame.shape[0],
                    "observation_count": detection["observations"], "model_version": f"lan3-demo-{model_hash[:12]}",
                    "severity": "unknown", "location_source": f"video_gpx_{gps['method']}", "location_status": "approximate",
                    "is_demo": True, "dataset_name": "Lan3_GPS", "source_video": video.name,
                    "source_video_sha256": audit["video_sha256"], "source_frame_index": frame_index,
                    "source_frame_time_s": round(seconds, 6), "gps_source_file": audit["gpx"],
                    "gps_method": gps["method"], "gps_gap_s": gps["gap_s"],
                    "gps_left_time": gps["left_time"], "gps_right_time": gps["right_time"],
                    "time_sync_note": f"original/same-device confirmed; {audit['start_source']}; tag difference={audit['creation_tag_difference_s']}s",
                    "image_url": None,
                }
                ok, image = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
                if not ok:
                    raise ValueError("Could not encode evidence image")
                best[track] = {"score": score, "row": row, "image_file": image_name,
                               "image_bytes": image.tobytes(), "annotated_bytes": base64.b64decode(parsed["annotated_image"])}
            if len(samples) % 20 == 0:
                print(f"{video.name}: {seconds:.1f}/{audit['duration_s']:.1f}s, {len(best)} candidates", flush=True)
    finally:
        cap.release()
    candidates = []
    for candidate in best.values():
        (output / "images" / candidate["image_file"]).write_bytes(candidate["image_bytes"])
        (output / "annotated" / candidate["image_file"]).write_bytes(candidate["annotated_bytes"])
        candidates.append({"row": candidate["row"], "image_file": "images/" + candidate["image_file"],
                           "annotated_file": "annotated/" + candidate["image_file"]})
    print(f"{video.name}: finished; {len(samples)} sampled frames, {len(candidates)} candidates", flush=True)
    return candidates, samples


def write_gallery(output, audits, candidates, max_gap=3):
    headers = f"<tr><th>Video</th><th>GPS samples</th><th>Duration</th><th>GPS coverage (gap ≤{max_gap:g}s)</th><th>Time-tag difference</th></tr>"
    rows = "".join(f"<tr><td>{html.escape(a['video'])}</td><td>{a['gps_point_count']}</td><td>{a['duration_s']:.2f}s</td><td>{a['coverage_percent']:.1f}%</td><td>{a['creation_tag_difference_s']}s</td></tr>" for a in audits)
    cards = []
    for candidate in candidates:
        d = candidate["row"]
        label = "Ổ gà" if d["class_name"] == "O_ga" else "Nứt lưới"
        cards.append(f"<article><h2>{label} · {d['confidence']:.0%}</h2><img loading='lazy' src='{candidate['annotated_file']}' alt='Khung hình nhận diện'><p>{d['source_video']} @ {d['source_frame_time_s']:.2f}s · {d['observation_count']} lần tracking</p><p>{d['latitude']:.7f}, {d['longitude']:.7f}</p><p>{d['captured_at']} · GPS {d['gps_method']} · khoảng mẫu {d['gps_gap_s']}s</p><p>Vị trí camera, chưa xác nhận tọa độ hư hỏng. Sai số GPS mét: chưa có.</p><small>ID: {d['id']}</small></article>")
    page = """<!doctype html><html lang='vi'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Lan3_GPS — nghiên cứu và demo</title><style>body{font:15px system-ui;background:#f3f5f8;color:#19283a;max-width:1200px;margin:auto;padding:24px;line-height:1.5}table{border-collapse:collapse;width:100%;background:white}th,td{padding:10px;border:1px solid #dce2e9;text-align:left}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;margin:24px 0}article{background:white;padding:16px;border-radius:10px;min-width:0}article img{width:100%;max-height:450px;object-fit:contain}h2{font-size:18px}small{overflow-wrap:anywhere;color:#64748b}.note{padding:16px;background:#fff3cd;border-radius:8px}</style><h1>Lan3_GPS: GPS từ file GPX và dữ liệu nhận diện demo</h1><p class='note'>Nhãn do model dự đoán, chưa phải ground truth. Không ngoại suy GPS; không nối qua khoảng mất tín hiệu quá ngưỡng. Tọa độ là vị trí camera tại lúc chụp, cần kiểm tra lại vị trí hư hỏng.</p>"""
    page += "<p>Ghép theo đồng hồ: thời gian khung hình UTC = thời gian bắt đầu trong metadata MOV (đổi từ +07:00 sang UTC) + presentation timestamp của khung hình. GPX đã có thời gian UTC; không cộng thêm 7 giờ lần nữa.</p>"
    page += f"<table>{headers}{rows}</table>"
    if (output / "gps-coverage.png").exists():
        page += "<img src='gps-coverage.png' style='width:100%;margin-top:20px' alt='Độ phủ GPS theo thời gian của 7 video'>"
    page += f"<p>{len(candidates)} bản ghi ứng viên. <a href='candidates.json'>JSON nhập database</a> · <a href='frame_gps.csv'>GPS theo khung hình</a> · <a href='audit.json'>Báo cáo đồng bộ</a> · <a href='import_lan3_demo.sql'>SQL bổ sung cột và nhập demo</a></p><div class='cards'>{''.join(cards)}</div></html>"
    (output / "index.html").write_text(page, "utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=WORKSPACE / "video/Lan3_GPS")
    parser.add_argument("--output", type=Path, default=WORKSPACE / "outputs/video-gps-demo")
    parser.add_argument("--model", type=Path, default=WORKSPACE / "weights_4-1_lan1/best.pt")
    parser.add_argument("--user-id", default=None)
    parser.add_argument("--fps", type=float, default=4)
    parser.add_argument("--confidence", type=float, default=0.4)
    parser.add_argument("--max-gps-gap", type=float, default=3)
    parser.add_argument("--audit-only", action="store_true")
    parser.add_argument("--offsets-json", type=Path, help="Optional {video1.MOV: seconds} recording-clock corrections")
    args = parser.parse_args()
    if not 0 < args.fps <= 30 or not 0 < args.confidence < 1 or not 0 < args.max_gps_gap <= 10:
        parser.error("Invalid frame rate, confidence or GPS gap")
    if args.user_id:
        uuid.UUID(args.user_id)
    output = args.output.resolve();output.mkdir(parents=True, exist_ok=True)
    (output / "images").mkdir(exist_ok=True);(output / "annotated").mkdir(exist_ok=True)
    offsets = json.loads(args.offsets_json.read_text("utf-8")) if args.offsets_json else {}
    audits, all_points, candidates, frames = [], [], [], []
    detector = None;model_hash = None
    if not args.audit_only:
        sys.path.insert(0, str(REPO / "inference"))
        from service import Detector
        detector = Detector(args.model);model_hash = sha256(args.model)
    for video in sorted(args.input.glob("*.MOV")):
        points = read_gpx(args.input / "GPS" / (video.stem + ".gpx"))
        audit = probe_video(video, points, args.max_gps_gap, offsets.get(video.name, 0))
        audits.append(audit)
        all_points.extend({"video": video.name, "time": iso(p["time"]), "latitude": p["latitude"], "longitude": p["longitude"], "segment": p["segment"]} for p in points)
        if detector:
            found, sampled = build_candidates(video, audit, points, detector, model_hash, output,
                                              args.fps, args.confidence, args.max_gps_gap, args.user_id)
            candidates.extend(found);frames.extend(sampled)
    report = {"dataset": "Lan3_GPS", "generated_at": iso(datetime.now(timezone.utc)),
              "max_gps_gap_s": args.max_gps_gap, "fps": args.fps, "confidence": args.confidence,
              "model_sha256": model_hash, "recording_sync": "User confirmed original videos and same device/clock",
              "videos": audits, "candidates": len(candidates),
              "counts_by_class": dict(Counter(c["row"]["class_name"] for c in candidates)),
              "location_note": "Approximate camera GPS, no horizontal accuracy reported in GPX; not surveyed defect coordinates"}
    (output / "audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), "utf-8")
    (output / "candidates.json").write_text(json.dumps(candidates, ensure_ascii=False, indent=2), "utf-8")
    csv_file(output / "gps_points.csv", all_points)
    csv_file(output / "coverage.csv", audits, ["video", "duration_s", "gps_point_count", "gps_points_in_video", "coverage_percent", "max_gpx_gap_s", "creation_tag_difference_s"])
    if frames:
        csv_file(output / "frame_gps.csv", frames)
    geojson = {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [c["row"]["longitude"], c["row"]["latitude"]]}, "properties": {k: v for k, v in c["row"].items() if k not in {"bbox", "latitude", "longitude"}}} for c in candidates]}
    (output / "detections.geojson").write_text(json.dumps(geojson, ensure_ascii=False, indent=2), "utf-8")
    write_gallery(output, audits, candidates, args.max_gps_gap)
    print(json.dumps({"candidates": len(candidates), "counts_by_class": report["counts_by_class"], "output": str(output)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
