"""Attach the eight reviewed Lan3_GPS JPEGs to existing rows, without replacing other images.

The explicit --upload flag writes JPEG data URLs to the legacy image_url column.
This small demo fallback needs no bucket creation or changes to storage permissions.
"""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
import html
import json
from pathlib import Path

import requests
from dotenv import dotenv_values
from PIL import Image

from import_video_demo import load_rows, REPO, WORKSPACE


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidates', type=Path, default=WORKSPACE / 'outputs/video-gps-demo/candidates.json')
    parser.add_argument('--env-file', type=Path, default=REPO / '.env')
    parser.add_argument('--upload', action='store_true')
    args = parser.parse_args()
    rows = load_rows(args.candidates)
    candidates = json.loads(args.candidates.read_text('utf-8'))
    photos = {}
    root = args.candidates.parent.resolve()
    for item in candidates:
        path = (root / item['annotated_file']).resolve()
        if not path.is_relative_to(root):
            raise ValueError('Image path outside demo folder')
        with Image.open(path) as picture:
            if picture.format != 'JPEG':
                raise ValueError('Expected a JPEG')
            picture.verify()
        raw = path.read_bytes()
        if len(raw) > 2_000_000:
            raise ValueError('Image too large for the small demo fallback')
        photos[item['row']['id']] = {
            'url': 'data:image/jpeg;base64,' + base64.b64encode(raw).decode('ascii'),
            'file': item['annotated_file'], 'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest(),
        }
    print(json.dumps({'prepared': len(photos), 'jpeg_bytes': sum(p['bytes'] for p in photos.values()),
                      'mode': 'database_data_url', 'upload': args.upload}))
    if not args.upload:
        return
    env = dotenv_values(args.env_file)
    url, key = env['VITE_SUPABASE_URL'], env['VITE_SUPABASE_ANON_KEY']
    session = requests.Session()
    session.headers.update({'apikey': key, 'Authorization': 'Bearer ' + key})
    filters = {'select': 'id,user_id,class_name,image_url',
               'id': 'in.(' + ','.join(row['id'] for row in rows) + ')'}

    def read_back():
        response = session.get(url + '/rest/v1/detections', params=filters, timeout=30)
        response.raise_for_status()
        return {row['id']: row for row in response.json()}

    existing = read_back()
    for row in rows:
        actual = existing.get(row['id'])
        if not actual or any(actual[key] != row[key] for key in ('user_id', 'class_name')):
            raise ValueError('Missing or mismatched demo observation: ' + row['id'])
        if actual['image_url'] and actual['image_url'] != photos[row['id']]['url']:
            raise ValueError('Refusing to replace an existing photo: ' + row['id'])
    # Check every row before the first mutation; then update only a still-empty image field.
    updated = 0
    for row in rows:
        if existing[row['id']]['image_url']:
            continue
        response = session.patch(url + '/rest/v1/detections', params={
            'id': 'eq.' + row['id'], 'user_id': 'eq.' + row['user_id'],
            'image_url': 'is.null', 'select': 'id'},
            json={'image_url': photos[row['id']]['url']},
            headers={'Prefer': 'return=representation'}, timeout=30)
        response.raise_for_status()
        if [record['id'] for record in response.json()] != [row['id']]:
            raise RuntimeError('Concurrent image change; stopped at ' + row['id'])
        updated += 1
    actual = read_back()
    cards = []
    for row in rows:
        photo = actual[row['id']]['image_url']
        if photo != photos[row['id']]['url']:
            raise RuntimeError('Photo read-back mismatch: ' + row['id'])
        raw = base64.b64decode(photo.split(',', 1)[1], validate=True)
        if hashlib.sha256(raw).hexdigest() != photos[row['id']]['sha256']:
            raise RuntimeError('JPEG hash mismatch: ' + row['id'])
        cards.append('<article><h2>' + html.escape(row['class_name']) + '</h2><img alt="Ảnh đọc từ DB: '
                     + html.escape(row['id']) + '" src="' + photo + '"><p>'
                     + html.escape(row['id']) + '</p></article>')
    receipt = {'project_url': url, 'updated': updated, 'already_present': len(rows) - updated,
               'verified': len(actual), 'mode': 'database_data_url', 'storage_uploaded': False,
               'completed_at': datetime.now(timezone.utc).isoformat(),
               'photos': {key: {k: v for k, v in value.items() if k != 'url'} for key, value in photos.items()}}
    args.candidates.with_name('db_photo_receipt.json').write_text(json.dumps(receipt, indent=2), 'utf-8')
    page = ('<!doctype html><meta charset="utf-8"><title>Ảnh demo đọc từ Supabase thật</title>'
            '<style>body{font:16px system-ui;margin:24px;background:#eef2f6}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}'
            'article{background:white;padding:16px;border-radius:12px}img{width:100%;height:420px;object-fit:contain}p{overflow-wrap:anywhere}</style>'
            '<h1>8 ảnh demo — đã đọc lại từ Supabase thật</h1><p>Ảnh có khung nhận diện, chưa phải nhãn đã xác minh.</p><main>'
            + ''.join(cards) + '</main>')
    args.candidates.with_name('db_photos.html').write_text(page, 'utf-8')
    print(json.dumps({k: v for k, v in receipt.items() if k != 'photos'}))


if __name__ == '__main__':
    main()
