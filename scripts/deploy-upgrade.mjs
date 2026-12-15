// Runs only in Vercel production builds, after Vite has compiled successfully.
// Credentials stay inside Vercel. SQL and access tests share one transaction.
import { readFile, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import pg from 'pg';
import { importAdministrativeAreas, verifyAdministrativeAreas, BOUNDARY_VERSION } from './import-administrative-areas.mjs';

const ref = 'vtjoeaacmcucibfnfrbq';
const migrations = [
  '20261208_tracking_gps.sql', '20261208_video_gpx_demo.sql',
  '20261208173245_roadguard_secure_sessions.sql',
  '20261215083856_administrative_areas.sql',
];
const sha = value => createHash('sha256').update(value).digest('hex');
function check(value, message) { if (!value) throw new Error(message); }

async function verifyAccess(client) {
  await client.query('SAVEPOINT access_tests');
  const password = randomBytes(24).toString('hex');
  const username = `deploy_test_${randomUUID()}`;
  async function headers(token = '') {
    await client.query("select set_config('request.headers', $1, true)", [JSON.stringify({ 'x-roadguard-session': token })]);
  }
  async function denied(query) {
    await client.query('SAVEPOINT denied_test');
    let code;
    try { await client.query(query); } catch (error) { code = error.code; }
    await client.query('ROLLBACK TO SAVEPOINT denied_test');
    await client.query('RELEASE SAVEPOINT denied_test');
    check(code === '42501', 'Access check: expected permission denial');
  }
  await client.query('SET LOCAL ROLE anon');
  await headers();
  check((await client.query('select id from public.detections')).rowCount === 0, 'Anonymous observations must be private');
  await denied('select password from public.custom_users');
  const member = (await client.query('select public.roadguard_login($1,$2,true) as result', [username, password])).rows[0].result;
  check(member.token && member.profile?.role === 'member', 'Signup must create a member session');
  await headers(member.token);
  check((await client.query('select public.roadguard_profile() as profile')).rows[0].profile.id === member.profile.id, 'Profile session check failed');
  check((await client.query("update public.custom_users set role='admin' where id=$1 returning id", [member.profile.id])).rowCount === 0, 'Member must not elevate role');
  check((await client.query("insert into public.detections(user_id,class_name,confidence,latitude,longitude) values($1,'O_ga',0.8,21,105) returning id", [member.profile.id])).rowCount === 1, 'Member observation insert failed');
  check((await client.query('select id from public.detections')).rowCount === 1, 'Member may only read own observations');
  check((await client.query("update public.detections set severity='high' returning id")).rowCount === 0, 'Member must not edit observations');
  await denied('select * from roadguard_private.passwords');
  await denied('select * from roadguard_private.admin_areas');
  await client.query('RESET ROLE');
  const admin = (await client.query("select id from public.custom_users where role='admin' and is_active order by created_at limit 1")).rows[0];
  check(admin, 'No active admin exists');
  const token = randomBytes(32).toString('hex');
  await client.query('insert into roadguard_private.sessions(token_hash,user_id) values($1,$2)', [sha(token), admin.id]);
  await client.query('SET LOCAL ROLE anon');
  await headers(token);
  check((await client.query('select public.roadguard_profile() as profile')).rows[0].profile.role === 'admin', 'Admin session check failed');
  const updated = await client.query("update public.detections set notes='deployment test',review_status='confirmed' where user_id=$1 returning id", [member.profile.id]);
  check(updated.rowCount === 1, 'Admin observation edit failed');
  check((await client.query('update public.custom_users set is_active=false where id=$1 returning id', [member.profile.id])).rowCount === 1, 'Admin user lock failed');
  await headers(member.token);
  check((await client.query('select public.roadguard_profile() as profile')).rows[0].profile === null, 'Locked user session must be revoked');
  await client.query('RESET ROLE');
  await client.query('ROLLBACK TO SAVEPOINT access_tests');
  await client.query('RELEASE SAVEPOINT access_tests');
  console.log('RoadGuard: access tests passed; all test users and rows rolled back.');
}

async function deploy() {
  if (process.env.VERCEL_ENV !== 'production') {
    console.log('RoadGuard: database upgrade skipped outside Vercel production.'); return;
  }
  check(process.env.VERCEL_PROJECT_ID === 'prj_ndQP5ubfDDuYjsX7ZZJbl81gR6DP', 'Unexpected Vercel project');
  const connectionString = process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING;
  check(connectionString, 'Vercel PostgreSQL connection is missing');
  const url = new URL(connectionString);
  check([url.hostname, decodeURIComponent(url.username)].some(value => value.includes(ref)), 'PostgreSQL connection points to a different project');
  const frontend = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  check(frontend && new URL(frontend).hostname === `${ref}.supabase.co`, 'Frontend/database project mismatch');
  const ca = await readFile(new URL('./supabase-root-ca.crt', import.meta.url), 'utf8');
  // pg URL SSL parameters override the explicit SSL options; retain strict
  // hostname verification and trust Supabase's documented private root CA.
  for (const parameter of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) url.searchParams.delete(parameter);
  const client = new pg.Client({ connectionString: url.toString(), ssl: { ca: [...rootCertificates, ca], rejectUnauthorized: true },
    connectionTimeoutMillis: 15000, query_timeout: 60000 });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query("set local lock_timeout='15s'");
    await client.query("set local statement_timeout='60s'");
    await client.query('select pg_advisory_xact_lock(742159031)');
    const schema = (await client.query("select table_name,column_name from information_schema.columns where table_schema='public' and table_name in ('custom_users','detections')")).rows;
    check(['custom_users.id','custom_users.password','detections.id','detections.image_url'].every(name => schema.some(row => `${row.table_name}.${row.column_name}` === name)), 'Unexpected application schema');
    console.log(`RoadGuard: inspected ${schema.length} application columns in the intended project.`);
    const snapshotSql = "select count(*)::int as rows, md5(coalesce(string_agg(id::text || coalesce(image_url,'') || coalesce(latitude::text,'NULL') || coalesce(longitude::text,'NULL'),'' order by id),'')) as fingerprint from public.detections";
    const before = (await client.query(snapshotSql)).rows[0];
    for (const name of migrations) {
      const sql = await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
      // Files remain runnable independently in SQL Editor; use the outer atomic transaction here.
      await client.query(sql.replace(/^\s*(BEGIN|COMMIT);\s*$/gm, ''));
      console.log(`RoadGuard: prepared ${name}`);
    }
    await importAdministrativeAreas(client);
    await verifyAdministrativeAreas(client);
    await client.query('update public.detections set latitude=latitude where admin_boundary_version is distinct from $1 or admin_status=\'pending\'', [BOUNDARY_VERSION]);
    const areas = (await client.query('select admin_status,count(*)::int from public.detections group by admin_status')).rows;
    console.log('RoadGuard: observation administrative status counts:', JSON.stringify(areas));
    await verifyAccess(client);
    const after = (await client.query(snapshotSql)).rows[0];
    check(before.rows === after.rows && before.fingerprint === after.fingerprint, 'Existing photos or locations changed');
    await client.query('COMMIT');
    await writeFile(new URL('../dist/roadguard-release.json',import.meta.url),JSON.stringify({
      commit:process.env.VERCEL_GIT_COMMIT_SHA, administrativeDataset:BOUNDARY_VERSION,
      wards:3321, provinces:34, databaseChecks:'passed', builtAt:new Date().toISOString(),
    }));
    console.log(`RoadGuard: database upgrade verified and committed; ${after.rows} existing observations preserved.`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    // Do not print raw connection strings, passwords, parameters, or server details.
    console.error(`RoadGuard: upgrade failed (${error.code || error.message || error.name}); production release stopped.`);
    throw new Error('Database preparation failed. Existing production deployment was not replaced.');
  } finally { await client.end().catch(() => {}); }
}

await deploy();
