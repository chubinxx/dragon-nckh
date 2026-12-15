import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';

export const BOUNDARY_VERSION = 'vn-units-v5.2.0-62b1abd';
const ZIP_SHA256 = '3e44d87ec775fea9159b2d8625add8d81aa7ea1dc8fe0d89b772b34d488353ee';
const ZIP_URL = 'https://raw.githubusercontent.com/thanglequoc/vietnamese-provinces-database/62b1abdfe39625289c37a58ef6678e9db3d37f84/json/vn_provinces_wards_geojson.zip';
function check(value, message) { if (!value) throw new Error(message); }

export async function importAdministrativeAreas(client) {
  const existing = (await client.query('select version,sha256 from roadguard_private.admin_dataset where singleton')).rows[0];
  if (existing?.version === BOUNDARY_VERSION && existing.sha256 === ZIP_SHA256) return;
  const catalogue = JSON.parse(await readFile(new URL('../src/data/vn-administrative-units.json',import.meta.url),'utf8'));
  const names = new Map(catalogue.flatMap(province => province.wards.map(ward => [ward.code, { ward_code:ward.code,
    ward_name:ward.name, province_code:province.code, province_name:province.name }])));
  const response = await fetch(ZIP_URL, { signal:AbortSignal.timeout(90000) });
  check(response.ok,'Boundary download failed');
  const bytes = new Uint8Array(await response.arrayBuffer());
  check(createHash('sha256').update(bytes).digest('hex') === ZIP_SHA256, 'Boundary archive checksum mismatch');
  const files = unzipSync(bytes, { filter: file => file.name.includes('/wards/') && file.name.endsWith('.geojson') });
  check(Object.keys(files).length === 3321 && names.size === 3321,'Boundary coverage is incomplete');
  let batch = [], imported = 0;
  async function flush() {
    if (!batch.length) return;
    await client.query(`insert into roadguard_private.admin_areas(ward_code,ward_name,province_code,province_name,boundary_version,geom)
      select r.ward_code,r.ward_name,r.province_code,r.province_name,$2,
        extensions.st_multi(extensions.st_collectionextract(extensions.st_makevalid(extensions.st_setsrid(extensions.st_geomfromgeojson(r.geometry::text),4326)),3))
      from jsonb_to_recordset($1::jsonb) as r(ward_code text,ward_name text,province_code text,province_name text,geometry jsonb)
      on conflict(ward_code) do update set ward_name=excluded.ward_name,province_code=excluded.province_code,
        province_name=excluded.province_name,boundary_version=excluded.boundary_version,geom=excluded.geom`, [JSON.stringify(batch),BOUNDARY_VERSION]);
    imported += batch.length; batch=[];
  }
  for (const [path, data] of Object.entries(files)) {
    const feature = JSON.parse(new TextDecoder().decode(data)).features?.[0];
    const code = String(feature?.properties?.code || feature?.id || '');
    check(names.has(code) && ['Polygon','MultiPolygon'].includes(feature?.geometry?.type),'Invalid boundary feature');
    batch.push({ ...names.get(code), geometry:feature.geometry });
    delete files[path];
    if (batch.length>=40) await flush();
  }
  await flush();
  check(imported===3321,'Boundary import did not finish');
  const quality = (await client.query(`select count(*)::int as wards,count(distinct province_code)::int as provinces,
    bool_and(extensions.st_isvalid(geom) and not extensions.st_isempty(geom)) as valid from roadguard_private.admin_areas where boundary_version=$1`,[BOUNDARY_VERSION])).rows[0];
  check(quality.wards===3321 && quality.provinces===34 && quality.valid,'Invalid administrative dataset');
  await client.query('insert into roadguard_private.admin_dataset(singleton,version,sha256) values(true,$1,$2) on conflict(singleton) do update set version=excluded.version,sha256=excluded.sha256,imported_at=now()', [BOUNDARY_VERSION,ZIP_SHA256]);
  await client.query('ANALYZE roadguard_private.admin_areas');
  check(Number((await client.query('select pg_database_size(current_database()) as bytes')).rows[0].bytes)<450*1024*1024,'Database exceeds the demo storage budget');
  console.log(`RoadGuard: imported and validated ${imported} ward polygons in 34 provinces (${BOUNDARY_VERSION}).`);
}

export async function verifyAdministrativeAreas(client) {
  await client.query('SAVEPOINT administrative_tests');
  const owner=(await client.query("select id from public.custom_users where role='admin' and is_active limit 1")).rows[0].id;
  const version=BOUNDARY_VERSION;
  // Isolated geometry tests: mainland, hole, island, shared edge and ambiguity.
  await client.query(`insert into roadguard_private.admin_areas(ward_code,ward_name,province_code,province_name,boundary_version,geom)
    values('99998','Test west','99','Test province',$1,extensions.st_geomfromtext('MULTIPOLYGON(((0 0,2 0,2 2,0 2,0 0),(0.2 0.2,0.2 0.4,0.4 0.4,0.4 0.2,0.2 0.2)),((4 0,5 0,5 1,4 1,4 0)))',4326)),
      ('99999','Test east','99','Test province',$1,extensions.st_multi(extensions.st_makeenvelope(2,0,3,2,4326)))`,[version]);
  async function insert(lat,lng,extra={}) {
    return (await client.query(`insert into public.detections(user_id,class_name,latitude,longitude,admin_ward_code,address_detail)
      values($1,'O_ga',$2,$3,'spoofed',$4) returning *`,[owner,lat,lng,extra.detail||''])).rows[0];
  }
  check((await insert(1,1)).admin_ward_code==='99998','Point-in-polygon failed');
  check((await insert(0.5,4.5)).admin_ward_code==='99998','Island lookup failed');
  check((await insert(0.3,0.3)).admin_status==='outside_coverage','Polygon hole must not match');
  check((await insert(1,2)).admin_status==='ambiguous','Shared edge must require review');
  check((await insert(1,1.999999)).admin_status==='near_boundary','GPS boundary uncertainty missing');
  check((await insert(null,null)).admin_status==='missing_coordinates','Missing GPS must stay unlocated');
  const row=await insert(1,1,{detail:'Old road'});
  const moved=(await client.query('update public.detections set longitude=2.5 where id=$1 returning admin_ward_code,address_detail',[row.id])).rows[0];
  check(moved.admin_ward_code==='99999' && moved.address_detail==='','Coordinate edit must refresh area and invalidate old road');
  const protectedRow=(await client.query("update public.detections set admin_ward_code='spoofed' where id=$1 returning admin_ward_code",[row.id])).rows[0];
  check(protectedRow.admin_ward_code==='99999','Clients must not spoof derived area fields');
  await client.query('ROLLBACK TO SAVEPOINT administrative_tests');
  await client.query('RELEASE SAVEPOINT administrative_tests');
  console.log('RoadGuard: administrative lookup, border, missing GPS and coordinate-edit tests passed.');
}
