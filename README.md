# RoadGuard AI

Camera scanning, per-session ByteTrack IDs, capture-time GPS, a persistent device
upload queue, and a Leaflet map with approximate/confirmed locations.

## Running locally

1. Set Supabase URL/public anon key and `VITE_HF_SPACE` in `.env` (see `.env.example`).
2. Apply `supabase/migrations/20261208_tracking_gps.sql` to the restored project.
   This adds columns/indexes; do **not** rerun `supabase_setup.sql`, which drops tables.
   Then apply the video provenance migration and
   `20261208173245_roadguard_secure_sessions.sql` before publishing this frontend.
   The latter migrates existing passwords to private hashes, creates session
   RPCs and enforces user/admin access. Verify against PostgreSQL before use.
3. Start the model API with `./run_tracking_api.ps1` from this repo. The launcher
   uses the workspace's `.venv-model-test` and new OpenVINO `model` directory.
4. Run `npm install`, `npm run dev`, then sign in and open `/scan`.
5. Set the Gradio URL to `http://127.0.0.1:7860` for PC-only testing. A phone needs
   a reachable, trusted HTTPS inference URL; phone localhost cannot reach the PC.

Use `npm test`, `npm run build`, `npm run lint`, and
`python -m unittest discover -s inference -p "test_*.py"` for checks.

For the deterministic browser fixture, start the inference API and Vite, then
open `/tests/browser-fixture.html`. The banner explicitly marks simulated camera,
GPS and database; inference uses the real model. The fixture starts with its DB
offline. Start scanning, wait for one queued observation, enable the mock DB,
sync, stop scanning, and open the map. The fixture is not a production build entry.

## Location and tracking behavior

GPS is sampled continuously and attached **before** inference. It must be <=2s
old and report <=15m horizontal accuracy. Only tracks observed twice and reaching
the lower 30% of the frame are stored. One row is saved per session/track; retries
reuse both row ID and storage path. Nearby physical defects are not merged.

GPS is the camera observation location. Without camera calibration it cannot
determine the exact ground coordinates of a defect ahead of the vehicle. Orange
markers show approximate locations and receiver accuracy; green markers have
been manually checked on the map, not surveyed. Verification preserves the
original camera coordinates and capture/GPS timestamps.

The scanner targets 5/10/20 metres (default 10), integrating valid native GPS
speed samples. Moving captures require both the target distance and a minimum
2-second gap; unknown speed falls back to 10 seconds, near-stationary to 15.
Each burst sends at most two changed frames, one request in flight, with a
20-frame session cap and 60-request daily cap per browser.
Static scenes and duplicate JPEGs are skipped. See
[the Vietnamese operating limits and trigger policy](docs/GIOI_HAN_QUET_VA_TRIGGER.md).
Actual throughput depends on the endpoint. It shows analyzed snapshots
separately from live video. Long gaps reset tracking identity. Neither the
implementation nor ZeroGPU guarantees real-time tracking on a moving vehicle.
Field video/GPS testing is still required. The new frontend requires the secure
session migration; it must not be deployed against the old plaintext login.
Tokens are opaque and roles are checked in the database on each request.
Demo photos default to inline JPEG data URLs in the observation row; optional
Storage mode needs a separately configured bucket and policies.

## Deployment

### Administrative areas

The production build also applies the additive administrative-area migration,
imports a pinned/checksummed ward polygon dataset once and backfills existing
coordinates. Database triggers assign province/ward names on new observations
and refresh them when coordinates change. History and map support accent-free
ward search and cascading province/ward filters. Road descriptions are entered
by admins; there are no automatic external reverse-geocoding calls.
See [source, version and limitations](docs/DIA_PHAN_HANH_CHINH.md).

### Offline video + GPX demo

`scripts/video_gps_demo.py` audits original MOV files and their same-name GPX
tracks, matches frame presentation timestamps to the recording clock, and builds
local demo candidates with evidence images. It respects video rotation, never
extrapolates GPS, never bridges separate GPX track segments, and rejects GPS gaps
over 3s by default. Missing horizontal accuracy remains NULL. It uses the same
per-session detector/tracker as the camera API, at a default 4 sampled frames/s.

Run it with Python from `.venv-model-test`, passing `--user-id` for an existing
`custom_users` account. Outputs go to `outputs/video-gps-demo` in the workspace.
Inspect `index.html`, `audit.json`, `frame_gps.csv`, and the candidate evidence.
The output is a set of model predictions, not ground-truth defect locations or
a guarantee that tracker IDs correspond to distinct physical defects.

Then run `scripts/import_video_demo.py` to prepare `import_lan3_demo.sql`.
This combines the additive tracking/source migrations and insert statements in
one transaction, marks rows `is_demo=true`, and preserves existing IDs and edits.
Run that SQL through an authorized Supabase SQL Editor. Once the migrations are
present, `--upload` can also insert via the configured REST API. Evidence images
stay local until separately uploaded. The completed Lan3_GPS import has 13 real
DB records with photos: 8 with coordinates and 5 without usable GPS.

Time anchoring uses the timezone-aware Apple creation date preferentially; both
creation tags and any disagreement are included in the audit. Original same-device
recording clocks were confirmed by the user. An offset override file is supported
for a later, explicitly measured correction; no automatic clock shift is inferred.

Frontend: Vercel (`vercel.json` supplies SPA route fallback). Backend: deploy
`inference/` as the root of a Gradio Space; see `inference/README.md`. ZeroGPU
requires the new two-class PyTorch checkpoint, not the old segmentation `best.pt`.
The inference API receives images/session timestamps, not GPS. Supabase handles
image/observation storage. Configure its project and policies before deployment.

---

## Original Vite template notes

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.
