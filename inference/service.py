"""One shared detector, isolated CPU ByteTrack state for each camera session."""
import base64
from dataclasses import dataclass, field
import math
import os
from pathlib import Path
import shutil
from types import SimpleNamespace
import tempfile
import threading
import time
import uuid

import cv2
import numpy as np
from PIL import ImageOps
import torch
from ultralytics import YOLO
from ultralytics.engine.results import Boxes
from ultralytics.trackers.byte_tracker import BYTETracker
import yaml

LABELS = {"Nut_luoi": "Nứt lưới", "O_ga": "Ổ gà"}


class SessionTracker(BYTETracker):
    @staticmethod
    def reset_id():
        # BYTETracker's default constructor resets a process-wide counter.
        # A second camera must never recycle the first camera's live IDs.
        pass


@dataclass
class Session:
    epoch: str = field(default_factory=lambda: uuid.uuid4().hex)
    last_capture: float = 0
    last_used: float = field(default_factory=time.monotonic)
    trackers: dict = field(default_factory=dict)
    hits: dict = field(default_factory=dict)


class TrackingSessions:
    def __init__(self, max_gap_ms=2000, ttl=300, max_sessions=64):
        self.sessions = {}
        self.lock = threading.Lock()
        self.max_gap_ms, self.ttl, self.max_sessions = max_gap_ms, ttl, max_sessions

    def update(self, boxes, names, session_id, captured_at):
        uuid.UUID(session_id)
        captured_at = float(captured_at)
        if not math.isfinite(captured_at) or captured_at <= 0:
            raise ValueError("Invalid capture timestamp")
        with self.lock:
            now = time.monotonic()
            self.sessions = {k: v for k, v in self.sessions.items() if now - v.last_used < self.ttl}
            previous = self.sessions.get(session_id)
            if previous and captured_at <= previous.last_capture:
                raise ValueError("Frames must arrive in capture order; do not retry inference for the same frame")
            interrupted = bool(previous and captured_at - previous.last_capture > self.max_gap_ms)
            if previous is None or interrupted:
                if previous is None and len(self.sessions) >= self.max_sessions:
                    oldest = min(self.sessions, key=lambda k: self.sessions[k].last_used)
                    del self.sessions[oldest]
                self.sessions[session_id] = Session()
            state = self.sessions[session_id]
            state.last_capture, state.last_used = captured_at, now
            tracks = []
            # Associate each class separately; a crack cannot inherit a pothole ID.
            for class_id in names:
                if class_id not in state.trackers:
                    args = SimpleNamespace(track_high_thresh=0.25, track_low_thresh=0.1,
                                           new_track_thresh=0.25, track_buffer=2,
                                           match_thresh=0.8, fuse_score=True)
                    state.trackers[class_id] = SessionTracker(args)
                subset = boxes[boxes.cls == class_id]
                for track in state.trackers[class_id].update(subset):
                    raw_id = int(track[4])
                    state.hits[raw_id] = state.hits.get(raw_id, 0) + 1
                    tracks.append((track[:7], f"{state.epoch}:{raw_id}", state.hits[raw_id]))
            return tracks, interrupted


class Detector:
    def __init__(self, model_path):
        path = Path(model_path).resolve()
        self.staging = None
        self.lock = threading.Lock()
        self.tracking = TrackingSessions()
        self.device = "0" if torch.cuda.is_available() else "cpu"
        self.imgsz = 1024
        if path.suffix == ".xml":
            path = path.parent
        if path.is_dir():
            metadata = yaml.safe_load((path / "metadata.yaml").read_text("utf-8"))
            if metadata.get("task") != "detect" or set(metadata["names"].values()) != set(LABELS):
                raise ValueError("Use the new two-class detection export, not the old segmentation model")
            self.imgsz = metadata["imgsz"]
            self.staging = tempfile.TemporaryDirectory(prefix="roadguard_tracking_")
            export = Path(self.staging.name) / "best_openvino_model"
            export.mkdir()
            for name in ("best.xml", "best.bin", "metadata.yaml"):
                shutil.copy2(path / name, export / name)
            self.model = YOLO(str(export), task="detect")
            self.device = "cpu"
        elif path.is_file() and path.suffix == ".pt":
            self.model = YOLO(str(path))
            if self.model.task != "detect" or set(self.model.names.values()) != set(LABELS):
                raise ValueError("best.pt must be the NEW detection checkpoint with Nut_luoi and O_ga")
            if self.device == "0":
                self.model.to("cuda:0")
        else:
            raise FileNotFoundError("Set MODEL_PATH to the new best.pt or the OpenVINO export directory")
        self.version = os.environ.get("MODEL_VERSION", path.name)

    def infer(self, image, confidence):
        image = ImageOps.exif_transpose(image).convert("RGB")
        if image.width * image.height > 20_000_000:
            raise ValueError("Image is too large")
        with self.lock:
            return self.model.predict(image, imgsz=self.imgsz, conf=min(confidence, 0.1),
                                      device=self.device, verbose=False)[0].cpu()

    def format_result(self, result, session_id, captured_at, confidence):
        tracks, interrupted = self.tracking.update(result.boxes.cpu().numpy(), result.names, session_id, captured_at)
        detections, rows = [], []
        for row, track_id, hits in tracks:
            if row[5] < confidence:
                continue
            x1, y1, x2, y2, _, score, class_id = row.tolist()
            name = result.names[int(class_id)]
            detections.append({"track_id": track_id, "observations": hits,
                               "class_name": name, "class_label": LABELS[name],
                               "confidence": round(score, 4),
                               "bbox": dict(zip(("x1", "y1", "x2", "y2"), [round(v, 1) for v in (x1, y1, x2, y2)]))})
            rows.append(row)
        result.boxes = Boxes(np.asarray(rows, dtype=np.float32).reshape(-1, 7), result.orig_shape)
        ok, buffer = cv2.imencode(".jpg", result.plot(), [cv2.IMWRITE_JPEG_QUALITY, 80])
        if not ok:
            raise RuntimeError("Could not encode result")
        h, w = result.orig_shape
        return {"session_id": session_id, "captured_at": captured_at,
                "detections": detections, "count": len(detections),
                "tracking_interrupted": interrupted, "model_version": self.version,
                "image_size": {"width": w, "height": h}, "speed_ms": result.speed,
                "annotated_image": base64.b64encode(buffer).decode("ascii")}
