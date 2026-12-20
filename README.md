# Đọc báo

Web app đọc tin VnExpress + Tuổi Trẻ trên iPhone (Safari → Chia sẻ → **Thêm vào MH chính**).

- **Tin chính hôm nay:** Claude tóm tắt các sự kiện lớn trong 24 giờ, gộp bài trùng giữa các báo và dẫn nguồn.
- **Dòng tin:** xếp theo giờ, đánh dấu tin mới từ lần xem trước, có chế độ gọn hoặc kèm ảnh.
- **Đọc ngay trong app:** nội dung bài được tải sẵn, vuốt sang phải để quay lại, chỉnh cỡ chữ, bài đã lưu đọc được khi mất mạng.

## Cách chạy

GitHub Actions (`.github/workflows/fetch.yml`) chạy khoảng 30 phút/lần:
1. `scripts/fetch.mjs`: lấy RSS, tải nội dung bài (48 giờ gần nhất) vào `site/a/`.
2. `scripts/digest.mjs`: gọi Claude tóm tắt tin chính (mặc định 3 giờ/lần) vào `site/digest.json`.
3. Đăng thư mục `site/` lên GitHub Pages.

## Bật tóm tắt AI

Settings → Secrets and variables → Actions → **New repository secret**, tên `ANTHROPIC_API_KEY`, dán khoá API lấy ở console.anthropic.com.
Muốn tóm tắt ngay: Actions → *Lấy tin & cập nhật web* → Run workflow → tick *Tóm tắt AI lại ngay*.

## Tuỳ chỉnh (`sources.json`)

- `sources`: thêm/bớt báo, mỗi chuyên mục là một link RSS.
- `ai.model`: `claude-opus-5-5` (chất lượng tốt nhất) hoặc `claude-haiku-5-5` (rẻ hơn nhiều).
- `ai.moi_bao_nhieu_gio`: bao lâu tóm tắt lại một lần.

Trang có `noindex` để không bị Google đưa vào kết quả tìm kiếm; nội dung bài là của các báo, chỉ dùng để đọc cá nhân.
