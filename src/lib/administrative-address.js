export function normalizeSearch(value = '') {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim().replace(/\s+/g, ' ');
}

export const ADMIN_STATUS = {
  resolved: 'Địa phận theo tọa độ', near_boundary: 'Gần ranh giới · cần kiểm tra',
  ambiguous: 'Chồng lấn ranh giới · cần kiểm tra', outside_coverage: 'Chưa xác định địa phận',
  missing_coordinates: 'Chưa có tọa độ', pending: 'Đang chờ xác định địa phận',
};

export function administrativeAddress(record) {
  return [record.address_detail, record.admin_ward_name, record.admin_province_name].filter(Boolean).join(', ');
}

export function matchesAdministration(record, { province = '', ward = '', search = '' } = {}) {
  return (!province || record.admin_province_code === province)
    && (!ward || record.admin_ward_code === ward)
    && (!normalizeSearch(search) || normalizeSearch(administrativeAddress(record)).includes(normalizeSearch(search)));
}
