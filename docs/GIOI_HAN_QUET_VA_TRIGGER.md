# Giới hạn quét đường và trigger cho bản demo miễn phí

Cập nhật ngày 09/12/2026. Đây là cấu hình thử nghiệm của RoadGuard, chưa phải
giới hạn tốc độ được kiểm định cho một hệ thống khảo sát đường.

## Trạng thái đã kiểm tra

- Space `nganha295309/dragon-nckh` đang RUNNING, có API `/detect_frame` và `best.pt`.
- Thử cùng một ảnh hai lần với timestamp giả lập cách nhau 500 ms: API mất lần
  lượt 4,458 s và 2,349 s; giữ cùng ID và tăng số quan sát từ 1 lên 2. Đây là
  smoke test API, không phải kiểm chứng tracking trên xe chạy hay hai ảnh thực tế.
- 13 ghi nhận và ảnh demo Lan3_GPS đã ở DB thật: 8 có GPS trên bản đồ, 5 chỉ có
  ảnh trong lịch sử vì thiếu GPS phù hợp. Ảnh nằm trong `image_url` dưới dạng
  data URL; bucket Storage chưa được tạo.
- Luồng camera mới cần migration tracking/GPS và phiên đăng nhập mới để lưu
  đầy đủ. Mặc định bản demo lưu JPEG (tối đa 1 MB) và thông tin trong cùng bản
  ghi DB, không cần bucket. Khi lỗi, hàng đợi giữ ảnh/bản ghi trên trình duyệt.
- Các thay đổi code và trạng thái deployment phải được kiểm tra riêng; Space
  đang chạy không có nghĩa web Vercel đã dùng giao diện mới.

## Điều kiện đặt điện thoại và phương tiện

Gắn camera cố định, dùng camera sau và hướng xuống phần mặt đường phía trước xe.
Ảnh cần đủ sáng, nhìn được bề mặt đường; tránh phần lớn khung hình bị nắp xe,
tay lái, kính phản chiếu hoặc xe phía trước che khuất. Giữ nguyên giá đỡ trong
một lượt thử. Rung, mờ chuyển động, mưa, bóng đổ và ban đêm có thể làm model sai.
Chưa có dữ liệu để công bố góc đặt, chiều cao hay khoảng cách nhìn tối ưu.

| Tình huống | Mục đích phù hợp hiện tại | Giới hạn |
|---|---|---|
| Đứng tại chỗ, hướng camera vào vết | Kiểm tra nhãn, khung nhận diện, kết nối | Không gửi lặp cảnh tĩnh; có thể chỉ có 1 quan sát nên chưa đủ điều kiện lưu |
| Đi bộ hoặc phương tiện di chuyển rất chậm | Demo luồng camera/GPS/tracking | Bắt đầu thử ở 0–5 km/h; vẫn có thể bỏ sót |
| Xe đạp/xe máy/ô tô ở 5–15 km/h | Đánh giá thực địa có đối chiếu video | Chưa đảm bảo phủ kín; mạng và hàng đợi GPU có thể tạo khoảng trống lớn |
| 15–30 km/h | Thử nghiệm giới hạn, không dùng để thống kê đầy đủ | Trigger rút ngắn nhưng không vượt được tốc độ xử lý của server |
| Trên 30 km/h | Ngoài phạm vi chế độ demo tiết kiệm | Tạm ngừng gửi ảnh nếu GPS tốc độ còn mới và đạt điều kiện chất lượng |

30 km/h là ngưỡng phần mềm do dự án chọn, không phải giới hạn kỹ thuật đã đo
của YOLO, giới hạn pháp lý hay cam kết nhận diện đầy đủ dưới tốc độ đó.

## Tốc độ và lịch trigger

Web lấy `GeolocationCoordinates.speed` (m/s), đổi sang km/h bằng nhân 3,6.
Chỉ dùng tốc độ hữu hạn, không âm, đi cùng mẫu GPS không quá 2 giây và có độ
chính xác báo cáo trong (0, 15] m. Không tự lấy chênh lệch hai tọa độ GPS làm
tốc độ vì GPS có thể trôi khi xe đứng yên. Giá trị `null` là chưa biết tốc độ.

Mặc định chọn khoảng cách mục tiêu **10 m**; có thể chọn 5/10/20 m. Tích phân
tốc độ GPS gốc theo thời gian giữa các mẫu hợp lệ (tối đa 2 s) để ước tính quãng
đường, không cộng khoảng cách giữa hai tọa độ bị trôi. Mẫu không hợp lệ không
đóng góp quãng đường. Đây là ước tính, không phải phép đo khoảng cách chính xác.

| Tốc độ GPS dùng được | Điều kiện chụp lượt tiếp theo khi server rảnh |
|---|---|
| Chưa có tốc độ đáng tin cậy | Sau ít nhất 10 s; không bảo đảm khoảng cách |
| 0–1,8 km/h | Sau ít nhất 15 s; vẫn bỏ qua cảnh không thay đổi |
| Trên 1,8 đến 30 km/h | Đã đi đủ khoảng cách mục tiêu **và** đã qua ít nhất 2 s |
| Trên 30 km/h | Tạm ngừng gửi |

Lượt đầu được phép chụp ngay. Khi có tốc độ, web hiển thị chu kỳ dự kiến
`clamp(khoảng cách / tốc độ, 2 s, 15 s)`; điều kiện chụp thật ở chế độ tự động
vẫn yêu cầu đi đủ khoảng cách. Ví dụ mục tiêu 10 m ở 10 km/h cần khoảng 3,6 s;
ở 30 km/h ngưỡng 2 s làm khoảng cách tối thiểu thành khoảng 16,7 m.

Có thể chọn thủ công 5/10/15 s. Ngưỡng tạm ngừng trên 30 km/h vẫn áp dụng.
GPS mất chất lượng sẽ chuyển về lịch 10 s, không chứng minh xe đang đi chậm.
Chọn lịch thủ công thay điều kiện khoảng cách, nhưng vẫn áp dụng ngưỡng tốc độ,
chặn khung trùng, giới hạn lượt và một request đang xử lý.

Mỗi lượt lấy tối đa 2 ảnh, cách nhau khoảng 0,5 s, trước khi chờ mạng. Ảnh và GPS
được ghép tại lúc chụp. Gửi ảnh lần lượt, chỉ có một inference request đang chờ;
không tạo backlog nhiều lượt và không gửi bù hàng loạt khi server chậm.
Camera vẫn hiển thị liên tục, kết quả nhận diện là các ảnh đã phân tích.
Nếu server bận, không thể bảo đảm khoảng cách tối đa. Web cảnh báo khi khoảng
cách ước tính vượt 1,5 lần mục tiêu; không gửi bù các vị trí đã đi qua.

Chu kỳ thực tế xấp xỉ `max(chu kỳ đặt, thời gian chụp + xử lý cả lượt)`.
Với hai lượt API đã đo, tổng chờ phản hồi khoảng 6,807 s, chưa cộng thời gian
chụp 0,5 s. Đây là một phép đo mẫu, không phải benchmark ổn định hay p95.

## Quãng đường bỏ trống và điều kiện phủ đường

Quãng đường xe đi giữa hai lượt: `d = v / 3,6 × T` (m), với v tính bằng km/h,
T là chu kỳ **thực tế** tính bằng giây.

| Tốc độ | T = 5 s | T = 7 s |
|---|---:|---:|
| 5 km/h | 6,9 m | 9,7 m |
| 10 km/h | 13,9 m | 19,4 m |
| 15 km/h | 20,8 m | 29,2 m |
| 30 km/h | 41,7 m | 58,3 m |

Đây là quãng đường giữa các lượt, không phải sai số GPS. Hai ảnh trong một lượt
không đồng nghĩa đã quan sát hết đoạn đường giữa hai lượt. Chưa đo vùng mặt
đường hữu ích trong ảnh, nên chưa thể khẳng định khoảng trống nào được phủ kín.

Sau khi đo được chiều dài vùng đường hữu ích D (m), điều kiện phủ cơ bản là
`T ≤ D / (v / 3,6)`. Ví dụ giả định D = 10 m và T = 7 s thì v phải không quá
5,14 km/h cho điều kiện phủ hình học đơn giản. Đây chưa bao gồm che khuất, cần
hai lần quan sát, GPS hay lỗi nhận diện. D = 10 m chỉ là ví dụ, chưa đo camera này.

## Chặn lãng phí và phân biệt hai loại trùng

1. So sánh ảnh xám 32×18 trước khi gửi. Nếu trung bình thay đổi dưới 1,5% thang
   0–255 thì bỏ qua, không gọi model và không trừ bộ đếm lượt gửi.
2. Tính SHA-256 của JPEG. Cùng một JPEG không được gửi lần hai trong cùng phiên,
   kể cả khi phản hồi request trước bị mất. Không tự retry inference ảnh cũ.
3. Ảnh thứ hai chỉ gửi nếu có thay đổi hình ảnh. Khoảng chụp 0,5 s có thể dài
   hơn do lịch trình duyệt/mã hóa; dùng timestamp thực tế, không giả timestamp.
4. Tab ẩn sẽ ngừng gửi thêm ảnh. Request đã gửi có thể vẫn đang được server xử lý.

Ngưỡng chuyển động là heuristic cần hiệu chỉnh: bóng đổ hoặc đổi sáng có thể
được xem là chuyển động; vết nhỏ có thể thay đổi quá ít và bị bỏ qua. Fingerprint
không chứng minh hai khung là cùng một vị trí mặt đường.

**Ảnh trùng khác với đối tượng trùng.** Một vết xuất hiện trong hai ảnh khác nhau
là dữ liệu xác nhận tracking có chủ đích. Chỉ lưu khi cùng track có ≥2 quan sát,
đạt ngưỡng confidence và đáy bbox nằm trong 30% dưới ảnh. Cảnh tĩnh chỉ gửi một
ảnh có thể chưa được lưu tự động; không nhân đôi ảnh để ép đủ hai quan sát.

Khoảng capture trên 2 s làm backend bắt đầu lượt tracking mới. Các burst có thể
mang ID khác nhau dù cùng vết. Hiện chỉ chống trùng bản ghi trong một track và
retry cùng UUID; chưa có hợp nhất cùng vết qua nhiều burst/phiên/lần đi qua.

## Giới hạn miễn phí

- Dừng sau tối đa 20 ảnh gửi trong một phiên, kể cả request lỗi đã gửi.
- Bộ đếm localStorage chặn ở 60 ảnh/ngày UTC, dùng chung các lần mở trang trên
  cùng origin. Đây là giới hạn phía client; nhiều tab/thiết bị, xóa dữ liệu hay
  nhiều người dùng không được kiểm soát như quota toàn hệ thống.
- Khi Space báo quota/rate limit thì dừng; sau 3 lỗi liên tiếp cũng dừng.
- Không cấu hình chuyển sang GPU trả phí hoặc dùng credit tự động trong code web.
- Bản đồ tải dữ liệu khi mở trang, sau khi sửa hoặc bấm Làm mới; không tải lại
  toàn bộ ảnh mỗi 10 s. Ảnh data URL vẫn chiếm dung lượng DB và lưu lượng tải,
  chỉ phù hợp demo nhỏ; cần chuyển sang Storage và phân trang khi tăng dữ liệu.
- Quota thật tính bằng thời gian GPU, không phải số ảnh. Giới hạn request không
  bảo đảm còn quota hoặc đảm bảo app chạy được cả ngày.

Theo [Hugging Face ZeroGPU](https://huggingface.co/docs/hub/spaces-zerogpu), tại
ngày kiểm tra người chưa đăng nhập có 2 phút GPU/ngày, tài khoản Free có 5 phút;
quota reset 24 giờ sau lần sử dụng đầu. Web hiện gọi API không kèm danh tính HF
của người dùng; đăng nhập RoadGuard không tương đương đăng nhập Hugging Face.
Bộ đếm ngày UTC của web không phải đồng hồ reset quota HF. Không nên suy ra
20 hoặc 60 ảnh sẽ luôn nằm trong quota; phải đo GPU runtime và theo dõi phản hồi.

Nếu cần khảo sát liên tục trên xe chạy, cần thử xử lý trên thiết bị hoặc backend
GPU ổn định, kèm đo throughput, vùng nhìn camera và tỷ lệ bỏ sót. Giảm số lượt
gọi trên ZeroGPU giúp demo tiết kiệm, không biến dịch vụ thành realtime có SLA.

## GPS và dữ liệu lưu

GPS là vị trí camera lúc chụp, chưa phải tọa độ vết phía trước. Chưa hiệu chuẩn
camera, không suy ra vị trí chính xác trên mặt đường hay công bố sai số mét cho
vết. GPS không đủ chất lượng thì vẫn có thể xem nhận diện, nhưng không tự lưu
tọa độ. Người kiểm tra xác nhận lại marker trên bản đồ.

Chỉ đánh dấu đồng bộ thành công sau khi DB xác nhận bản ghi chứa ảnh. Chế độ
Storage tùy chọn cần cả upload ảnh và DB thành công. Không thấy ảnh hoặc lỗi
schema không được diễn giải thành “đã lưu”; giữ hàng đợi để đồng bộ sau.

## Cách kiểm chứng trước khi dùng khảo sát

- Chọn đoạn thử có số vết đã đánh dấu và vị trí tham chiếu; quay video gốc để đối
  chiếu offline. Giữ bộ đánh giá riêng khỏi dữ liệu huấn luyện.
- Thử nhiều lần ở 0/5/10/15 km/h, cùng cách đặt máy, gồm đứng yên và che camera.
- Ghi thời điểm capture, speed, accuracy, fingerprint skip, lượt API, thời gian
  chờ, GPU runtime nếu có, track ID và bản ghi đồng bộ.
- Đo số vết thật, số tìm được, số bỏ sót, báo nhầm và bản ghi trùng; báo cáo độ
  trễ p50/p95. Không lấy smoke test lặp cùng ảnh thay cho đo recall trên đường.
- Thử tab ẩn, GPS null/cũ/kém, mạng rớt, hết quota, tải lại trang và hết budget.
- Chỉ công bố dải tốc độ vận hành sau khi có kết quả đo theo cấu hình camera,
  mạng và backend thực tế.

Kiểm thử giao diện với 8 bản ghi mô phỏng: bộ lọc Tất cả/Ổ gà/Nứt lưới cho
kết quả 8/5/3 marker. Camera mô phỏng giữ nguyên một ảnh trong hơn 30 giây chỉ
gửi 1 lượt; các khung sau bị bỏ qua. Kiểm thử này không ghi DB thật.

Mã triển khai: `src/lib/scan-policy.js`, `src/pages/Scan.jsx`.
Kiểm tra chính sách bằng `npm test`, build bằng `npm run build`.
