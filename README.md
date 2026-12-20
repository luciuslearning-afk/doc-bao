# Đọc báo

Web app đọc tin VnExpress + Tuổi Trẻ, chạy trên iPhone (Safari → Chia sẻ → **Thêm vào MH chính**).

- GitHub Actions tự lấy RSS khoảng 30 phút/lần (`scripts/fetch.mjs`) và đăng web lên GitHub Pages.
- **Thêm/bớt báo:** sửa `sources.json` (mỗi dòng là một link RSS + tên chuyên mục), commit là web tự cập nhật.
- Lấy tin ngay: tab **Actions** → *Lấy tin & cập nhật web* → **Run workflow**.
