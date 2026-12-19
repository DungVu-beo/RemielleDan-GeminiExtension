#NOTE: project này 100% vide code, chủ tút đ biết gì về code 
# Remielle – Gemini Companion

Extension Chrome thêm nhân vật Remielle vào https://gemini.google.com.

| Animated WebP | Khi nào hiển thị |
| --- | --- |
| `kiss.webp` | Luôn hiển thị ở góc dưới bên trái |
| `leisure1.webp` ↔ `leisure2.webp` | Gemini rảnh – mỗi hoạt ảnh chạy hết 1 vòng rồi đổi sang cái kia |
| `think.webp` | Gemini đang suy nghĩ (đã gửi câu hỏi, chưa có chữ trả lời) |
| `write.webp` | Gemini đang viết câu trả lời ra |
| `impress.webp` | Gemini vừa trả lời xong (phát 4 vòng ~10.2s rồi về trạng thái rảnh) |

## Cài đặt
1. Mở `chrome://extensions`, bật **Developer mode**.
2. Bấm **Load unpacked** → chọn thư mục `gemini-remielle`.
3. Mở lại / tải lại tab Gemini.

## Sử dụng
- **Nhấn vào nhân vật**: hiệu ứng jelly/wobble đàn hồi.
- **Kéo thả**: di chuyển nhân vật tự do trên màn hình; vị trí được **neo theo tỉ lệ khung hình (`{ rx, ry }`)** để tự co giãn hợp lý khi đổi kích thước cửa sổ (vẫn tương thích ngược dữ liệu `{ x, y }` cũ). **Nhấp đúp** để đưa về vị trí mặc định.
- **🔒 Khóa vị trí**: cố định vị trí (chặn kéo lệch & nhấp đúp); khi giữ chuột kéo sẽ có hiệu ứng kéo giãn đàn hồi như thạch rồi nảy về form chuẩn.
- **👻 Tự mờ khi di chuột qua**: tự giảm độ mờ khi rê chuột qua nhân vật (không áp dụng lúc đang kéo) để không che chữ khi đọc/gõ.
- **Menu chuột phải nhanh** (trong Shadow DOM): nhấp chuột phải trực tiếp lên nhân vật để khóa/mở khóa vị trí, bật/tắt tự mờ khi di chuột, đặt lại vị trí, ẩn nhân vật đó, hoặc (trên nhân vật trạng thái) xem thử nhanh **Rảnh / Nghĩ / Viết / Xong**.
- **Menu Popup** (bấm icon extension):
  - Hiển thị trạng thái trực tiếp trên tab Gemini hiện tại và **nhấn vào từng trạng thái để xem thử hoạt ảnh ngay lập tức**.
  - Bật/tắt từng nhân vật, khóa vị trí, **👻 Tự mờ khi di chuột qua**, chỉnh kích thước `kiss` / nhân vật trạng thái, độ trong suốt, và thanh **Mức độ Jelly / Đàn hồi** (`0%` – `200%`).
  - Nút **↺ Đặt lại vị trí** (chỉ reset vị trí) và **↺ Mặc định** (khôi phục toàn bộ cài đặt ban đầu).

## Cách nhận biết trạng thái
- **Đang suy nghĩ (`think.webp`)**: kích hoạt ngay khi nhấn Enter / nút Gửi hoặc khi nút Stop đang hiện mà chưa có nội dung trả lời mới. Nếu bấm Stop để hủy giữa chừng, nhân vật dừng về rảnh ngay (không chạy `impress.webp`).
- **Đang viết (`write.webp`)**: chữ trả lời thật sự xuất hiện trong phần nội dung chính (bỏ qua khối suy nghĩ `model-thoughts` và các thay đổi DOM lặt vặt khi mở/đóng chat).
- **Vừa trả lời xong (`impress.webp`)**: phát 4 vòng (~10.2s) sau khi Gemini viết xong câu trả lời rồi quay về trạng thái rảnh.
- **Rảnh (`leisure1.webp` ↔ `leisure2.webp`)**: luân phiên liên tục khi không có tác vụ (tự tạm dừng hẹn giờ khi chuyển sang tab khác hoặc tắt extension để tiết kiệm tài nguyên).
