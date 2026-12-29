# Đọc báo

Web app đọc tin VnExpress, Tuổi Trẻ, CafeF, VnEconomy, CNBC, Ars Technica, TechCrunch, ScienceDaily trên iPhone (Safari → Chia sẻ → **Thêm vào MH chính**).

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

## Nút «Tóm tắt ý chính» trong bài (Cloudflare Worker)

Trình duyệt không gọi thẳng được API AI (khoá phải giấu, API chặn CORS), nên cần một trạm trung gian miễn phí trên Cloudflare (`cloudflare/worker.js`). Làm 1 lần:

1. Tạo tài khoản ở dash.cloudflare.com, vào **Workers & Pages** một lần để nhận tên miền `*.workers.dev`.
2. **My Profile → API Tokens → Create Token** → mẫu **Edit Cloudflare Workers** → tạo, chép token.
3. Chép **Account ID** (trang Workers & Pages, cột bên phải).
4. Thêm 3 secret trong GitHub: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `APP_PASS` (mật khẩu tự đặt để chỉ mình bạn dùng được trạm).
5. Actions → **Triển khai trạm tóm tắt (Cloudflare Worker)** → Run workflow. Log in ra địa chỉ `https://doc-bao-ai.<tên>.workers.dev`.
6. Ghi địa chỉ đó vào `ai.worker_url` trong `sources.json`. Lần đầu bấm nút trong app sẽ hỏi `APP_PASS`, nhập 1 lần là xong.

**Hỏi AI tìm dữ liệu trên mạng (tuỳ chọn):** khi câu hỏi cần số liệu ngoài bài, trạm tự tìm rồi trả lời kèm nguồn. Mặc định tra Wikipedia. Muốn tìm cả web (tin, số liệu mới), lấy khoá miễn phí ở app.tavily.com (dạng `tvly-…`), thêm secret `TAVILY_API_KEY` trong GitHub rồi chạy lại workflow «Triển khai trạm tóm tắt».

## Tuỳ chỉnh (`sources.json`)

- `sources`: thêm/bớt báo, mỗi chuyên mục là một link RSS.
- `ai.provider`, `ai.base_url`, `ai.models`: nơi gọi AI và danh sách model (model đầu lỗi thì tự thử model sau).
- `ai.worker_url`: địa chỉ trạm tóm tắt từng bài (xem mục trên).
- `ai.gio_tom_tat`: các giờ trong ngày (giờ Việt Nam) sẽ tóm tắt lại, mặc định `[8, 12, 15, 18, 21]`.

Trang có `noindex` để không bị Google đưa vào kết quả tìm kiếm; nội dung bài là của các báo, chỉ dùng để đọc cá nhân.

## Tủ manga (`site/manga/`)

Web app đọc truyện từ một folder Google Drive riêng tư, đăng tại `/doc-bao/manga/`. App gọi thẳng Drive API từ trình duyệt với quyền chỉ xem; tiến độ đọc và ảnh lưu tạm nằm trên máy.

Truyện có thể là folder ảnh hoặc file nén. CBZ/ZIP đọc từng trang, không tải cả file; CBR/RAR, CB7/7Z, CBT/TAR (kể cả .tar.gz, .bz2, .xz) phải tải cả file rồi giải nén trên máy bằng 7-Zip (`site/manga/lib/`, lấy từ gói npm `7z-wasm` 1.2.0, giấy phép LGPL + unRAR).

**Thể loại:** bấm + ở hàng trên cùng, đặt tên rồi chạm vào các bìa muốn cho vào. Mỗi truyện chỉ ở một thể loại, chưa xếp thì nằm ở Default; ô tìm kiếm tìm trong mọi thể loại. Thể loại lưu trên từng máy, không ghi gì lên Drive.

**Bong bóng:** bật nút này rồi chạm vào bong bóng thoại, chỉ bong bóng đó nổi to lên. Bật thêm **Kế tiếp** thì chạm tiếp là sang bong bóng kế: đọc hết khung tranh này mới sang khung kế, hết trang thì sang trang. Nút − và + chỉnh mức phóng. AI chạy trên máy (`site/manga/lib/ai/`, xem `NOTICE.txt`), ảnh không gửi đi đâu.

Cần một OAuth Client ID (làm 1 lần tại console.cloud.google.com):

1. Tạo project, bật **Google Drive API**.
2. **Google Auth Platform**: tạo app loại External, để trạng thái Testing, thêm Gmail của bạn vào **Test users**.
3. **Clients → Create client → Web application**, thêm **Authorized redirect URI** đúng từng ký tự: `https://luciuslearning-afk.github.io/doc-bao/manga/`
4. Chép Client ID (không cần Client secret) vào `CLIENT_ID` trong `site/manga/index.html`.

Phiên Google dài khoảng 1 giờ; hết phiên app tự gia hạn, không được thì hiện nút đăng nhập.
