# Địa phận hành chính hai cấp

Đối tượng mới được gán xã/phường/đặc khu và tỉnh/thành ngay trong trigger DB,
không gọi dịch vụ định vị ngược từ frontend và không truyền GPS tới bên thứ ba.
Sửa tọa độ sẽ tính lại địa phận và xóa mô tả đường cũ. Admin có thể bổ sung tên
đường/mô tả trong chi tiết ghi nhận; bản này không tự suy đoán số nhà hay tên đường.

## Nguồn và phiên bản

- Danh mục và polygon: [Vietnamese Provinces Database v5.2.0](https://github.com/thanglequoc/vietnamese-provinces-database/tree/62b1abdfe39625289c37a58ef6678e9db3d37f84).
- Commit cố định: `62b1abdfe39625289c37a58ef6678e9db3d37f84`.
- Polygon gốc từ bản đồ tham khảo đơn vị hành chính của Nhà xuất bản Tài nguyên,
  Môi trường và Bản đồ Việt Nam: https://sapnhap.bando.com.vn/.
- Mã phiên bản lưu trên bản ghi: `vn-units-v5.2.0-62b1abd`.
- Archive được kiểm SHA-256 trước khi nhập, kiểm 3.321 mã xã duy nhất/34 tỉnh,
  `ST_MakeValid`, hình học không rỗng và ngân sách DB dưới 450 MiB.
- Không lấy điểm trung tâm hay ánh xạ tên xã cũ để đoán ranh giới. Danh mục này
  là bản tham khảo có phiên bản, không phải cam kết bao gồm mọi thay đổi pháp lý
  sau ngày phát hành. Khi nâng nguồn cần kiểm lại phiên bản và tính lại địa phận.
- Geometry không được gửi vào bundle frontend. Chỉ danh mục tên/mã (~146 KB trước
  gzip) dùng cho bộ chọn. Dữ liệu polygon tải một lần khi build production cần
  cập nhật; các build sau bỏ qua nếu checksum/phiên bản không đổi.

## Kết quả và giới hạn

`resolved`: điểm nằm trong một polygon; `near_boundary`: điểm nằm sát ranh giới
trong phạm vi sai số GPS báo cáo (mặc định 15 m khi thiếu; tối thiểu 2 m).
`ambiguous`: nhiều polygon cùng bao phủ điểm, không tùy ý chọn một xã.
`outside_coverage`: không khớp polygon; `missing_coordinates`: không có GPS.
Không tự chọn xã gần nhất. Điểm GPS camera vẫn chưa phải tọa độ khảo sát chính
xác của ổ gà phía trước xe. Tên đường do admin nhập được phân biệt với kết quả
đối chiếu địa giới tự động.

Lịch sử và bản đồ có bộ lọc tỉnh → xã và tìm không dấu, kết hợp loại hư hỏng.
CSV xuất mã/tên hai cấp, địa chỉ, trạng thái và phiên bản. Dữ liệu không có GPS
vẫn xem được khi chọn tất cả, không được gán địa phương giả.

Production build áp dụng migration cộng thêm và backfill trong cùng transaction,
kiểm RLS/đăng nhập, polygon có lỗ/đảo, điểm biên, GPS thiếu, đổi tọa độ, chống giả
trường địa phận; rollback toàn bộ dữ liệu kiểm thử. Ảnh/tọa độ bản ghi cũ phải
giữ nguyên. Release chỉ được tạo sau khi các kiểm tra đạt.

## Giấy phép và ghi nguồn

Upstream repository publishes the following license. GIS documentation also
attributes its original boundary source to Bando.com.vn; retain that attribution
and review the original provider's terms before redistributing the raw geometry.
This project downloads the pinned reference archive for server-side use and
does not republish the raw polygon archive as frontend assets.

MIT License

Copyright (c) 2021 Thang Le Quoc

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
