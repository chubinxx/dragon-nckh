import { useId } from 'react';
import catalogue from '../data/vn-administrative-units.json';
import { normalizeSearch } from '../lib/administrative-address';
import './AdministrativeFilter.css';

export default function AdministrativeFilter({ value, onChange }) {
  const id = useId();
  const term = value.search;
  const selected = catalogue.find(province => province.code === value.province);
  const options = (selected ? [selected] : catalogue).flatMap(province => province.wards.map(ward => ({ ...ward, province })))
    .filter(ward => normalizeSearch(`${ward.name} ${ward.province.name}`).includes(normalizeSearch(term)));
  const chosen = options.some(ward => ward.code === value.ward) ? value.ward : '';
  return <fieldset className="administrative-filter">
    <legend>Địa phận hành chính</legend>
    <div className="administrative-fields">
      <label htmlFor={`${id}-province`}>Tỉnh / thành phố<select id={`${id}-province`} value={value.province} onChange={event => { onChange({ province: event.target.value, ward: '', search: '' }); }}>
        <option value="">Tất cả tỉnh / thành</option>{catalogue.map(province => <option key={province.code} value={province.code}>{province.name}</option>)}
      </select></label>
      <label htmlFor={`${id}-search`}>Tìm xã / phường<input id={`${id}-search`} type="search" placeholder="Gõ tên có dấu hoặc không dấu…" value={term}
        onChange={event => { onChange({ ...value, ward: '', search: event.target.value }); }} /></label>
      <label htmlFor={`${id}-ward`}>Xã / phường / đặc khu<select id={`${id}-ward`} value={chosen} onChange={event => {
        const ward = options.find(option => option.code === event.target.value);
        if (ward) { onChange({ province: ward.province.code, ward: ward.code, search: '' }); }
        else onChange({ ...value, ward: '', search: term });
      }}><option value="">{options.length ? `Tất cả kết quả (${options.length})` : 'Không tìm thấy đơn vị'}</option>
        {options.map(ward => <option key={ward.code} value={ward.code}>{ward.name}{selected ? '' : ` · ${ward.province.name}`}</option>)}
      </select></label>
    </div>
    {(value.province || value.ward || term) && <button type="button" className="administrative-reset" onClick={() => { onChange({ province: '', ward: '', search: '' }); }}>Xóa lọc địa phận</button>}
  </fieldset>;
}
