# Đọc báo

Web app đọc tin VnExpress, Tuổi Trẻ, CafeF, CNBC, The Verge, Ars Technica trên iPhone (Safari → Chia sẻ → **Thêm vào MH chính**).

- **Tin chính hôm nay:** AI tóm tắt các sự kiện lớn trong 24 giờ, gộp bài trùng giữa các báo và dẫn nguồn.
- **Dòng tin:** xếp theo giờ, đánh dấu tin mới từ lần xem trước, có chế độ gọn hoặc kèm ảnh.
- **Đọc ngay trong app:** nội dung bài được tải sẵn, vuốt sang phải để quay lại, chỉnh cỡ chữ, bài đã lưu đọc được khi mất mạng.

## Cách chạy

GitHub Actions (`.github/workflows/fetch.yml`) chạy khoảng 30 phút/lần:
1. `scripts/fetch.mjs`: lấy RSS, tải nội dung bài (48 giờ gần nhất) vào `site/a/`.
2. `scripts/digest.mjs`: gọi AI tóm tắt tin chính lúc 8h, 12h, 15h, 18h, 21h (giờ Việt Nam) vào `site/digest.json`.
3. Đăng thư mục `site/` lên GitHub Pages.

## Bật tóm tắt AI

Settings → Secrets and variables → Actions → **New repository secret**:

- Dùng API chuẩn OpenAI (mặc định, đang trỏ tới aikeygiare.id.vn, model Gemini): tên `AI_API_KEY`, giá trị là khoá `mk-live-…`.
- Dùng Claude API: đổi `ai.provider` thành `anthropic` trong `sources.json`, thêm secret `ANTHROPIC_API_KEY`.

Muốn tóm tắt ngay: Actions → *Lấy tin & cập nhật web* → Run workflow → tick *Tóm tắt AI lại ngay*. Xem log bước `node scripts/digest.mjs` nếu không thấy tin chính.

## Tuỳ chỉnh (`sources.json`)

- `sources`: thêm/bớt báo, mỗi chuyên mục là một link RSS.
- `ai.provider`, `ai.base_url`, `ai.models`: nơi gọi AI và danh sách model (model đầu lỗi thì tự thử model sau).
- `ai.gio_tom_tat`: các giờ trong ngày (giờ Việt Nam) sẽ tóm tắt lại, mặc định `[8, 12, 15, 18, 21]`.

Trang có `noindex` để không bị Google đưa vào kết quả tìm kiếm; nội dung bài là của các báo, chỉ dùng để đọc cá nhân.
