import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeSearch, administrativeAddress, matchesAdministration } from '../src/lib/administrative-address.js';

test('Vietnamese address search ignores accents, case and repeated spaces', () => {
  assert.equal(normalizeSearch('  PHƯỜNG   ĐỒNG KỴ '), 'phuong dong ky');
  const record = { admin_province_code:'24', admin_ward_code:'09286', admin_ward_name:'Phường Đồng Kỵ', admin_province_name:'Thành phố Bắc Ninh' };
  assert.ok(matchesAdministration(record,{search:'dong ky'}));
  assert.ok(matchesAdministration(record,{province:'24',ward:'09286'}));
  assert.equal(matchesAdministration(record,{province:'01'}),false);
  assert.equal(matchesAdministration(record,{ward:'00004'}),false);
  assert.equal(matchesAdministration({}, {search:'dong ky'}),false);
  assert.ok(matchesAdministration({}, {}));
  assert.equal(administrativeAddress({...record,address_detail:'Đường khảo sát'}),'Đường khảo sát, Phường Đồng Kỵ, Thành phố Bắc Ninh');
});

test('two-level picker catalogue has unique text codes and all wards belong to a province', () => {
  const provinces=JSON.parse(readFileSync(new URL('../src/data/vn-administrative-units.json',import.meta.url),'utf8'));
  assert.equal(provinces.length,34);
  const wards=provinces.flatMap(province=>province.wards);
  assert.equal(wards.length,3321);
  assert.equal(new Set(wards.map(ward=>ward.code)).size,3321);
  assert.ok(provinces.every(province=>/^\d{2}$/.test(province.code) && province.wards.length));
  assert.ok(wards.every(ward=>/^\d{5}$/.test(ward.code) && ward.name));
});
