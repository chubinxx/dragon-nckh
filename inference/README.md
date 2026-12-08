---
title: RoadGuard Camera Tracking
emoji: 🛣️
colorFrom: blue
colorTo: purple
sdk: gradio
sdk_version: 6.33.0
app_file: app.py
python_version: '3.12'
---

# RoadGuard camera API

Deploy the contents of this `inference` directory to a Gradio Space. This is the
new two-class **detection** API. Do not upload the old five-class segmentation
checkpoint from `web/model/best.pt`.

For ZeroGPU/NVIDIA, provide the new `best.pt` at the Space root, or set
`MODEL_REPO_ID`, `MODEL_FILENAME` and an immutable `MODEL_REVISION` to download it
from a Hugging Face model repo. Private weights use an `HF_TOKEN` Space secret.
An OpenVINO export runs on CPU and does not benefit from NVIDIA ZeroGPU.

The `spaces` dependency is deliberately unpinned: Hugging Face injects its own
ZeroGPU-compatible version during the build. Pinning a different version causes
a pip dependency conflict before the app can start.

For local continuous processing, set `MODEL_PATH` to the export directory
containing `best.xml`, `best.bin`, `metadata.yaml`, then run `python app.py`.
The existing `.venv-model-test` can run this after installing requirements.
On a phone, use a trusted HTTPS endpoint on an accessible server. Phone
`localhost` is the phone itself; the PC's HTTP localhost is only for PC testing.

The web uses `@gradio/client` with endpoint `/detect_frame` and four inputs:
image file, camera session UUID, capture time in Unix milliseconds, confidence.
GPS is deliberately excluded from inference uploads and is attached locally to
the captured frame before any network/queue delay.

ByteTrack state is separated by session **and class**. Capture gaps over 2s,
process restarts, and session eviction break identity continuity. IDs are scoped
to a session, not permanent IDs for physical road defects. ZeroGPU is for demos:
it does not guarantee dense frame arrival while a vehicle is moving. Set short
GPU durations only after measuring runtime on the actual hardware.

## Database and map

Apply `../supabase/migrations/20261208_tracking_gps.sql` to the intended Supabase
project. It only adds columns and indexes. Do not rerun the legacy destructive
`supabase_setup.sql`. Existing project authentication/storage policies are not
changed by this migration.

GPS at capture must be <=2s old and have reported accuracy <=15m. An observation
requires at least two tracking hits and a box reaching the lower 30% of the frame.
One DB row is saved per session/track. Records and JPEGs are queued in IndexedDB;
retries reuse the primary key and storage path. A new camera session can still
report the same physical defect; nearby defects are not automatically merged.

Camera GPS is an **approximate observation position**, not the defect coordinate.
The map shows this distinction and the receiver's uncertainty circle. The circle
does not include camera-to-defect distance, slope, latency between GPS fixes,
or other positioning errors. A reviewer can correct the marker on the map;
this records `location_source=manual`, not surveyed ground truth.

Moving-vehicle ground projection requires measured camera intrinsics, distortion,
mount height/orientation, synchronized heading/location and road geometry.
Centimeter-level claims require suitable positioning hardware and field validation.
