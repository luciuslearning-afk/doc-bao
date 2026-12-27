# Torrent lên Drive

App chạy ngay trên máy của bạn (tablet Android hoặc máy tính): dán link magnet hoặc chọn file `.torrent`, app tải về, đẩy lên folder Google Drive bạn chỉ định, so md5 với bản trên Drive rồi mới xoá bản trong máy (tick **Giữ lại bản trong máy** nếu không muốn xoá). Giao diện mở trong trình duyệt ở `http://localhost:8899`, máy khác không vào được.

## Android (Termux)

1. Cài **Termux** từ [F-Droid](https://f-droid.org/packages/com.termux/).
2. Mở Termux, dán lệnh này rồi Enter, đợi tới khi hiện chữ *Xong*:

   ```
   curl -fsSL https://raw.githubusercontent.com/luciuslearning-afk/doc-bao/claude/festive-noether-aw0piy/torrent/cai-android.sh | bash
   ```
3. Gõ `torrent`. App mở trong trình duyệt. Tắt: quay lại Termux, bấm Ctrl rồi C.
4. Cài đặt Android → Ứng dụng → Termux → Pin → **Không hạn chế**, để máy không tắt app khi đang tải.

Cập nhật app: dán lại lệnh ở bước 2. Bản giữ lại trong máy nằm trong bộ nhớ riêng của Termux, app khác không thấy trực tiếp.

## Máy tính

Cài Node.js (22 trở lên) và aria2: macOS `brew install node aria2`; Windows `winget install OpenJS.NodeJS.LTS` rồi `winget install aria2.aria2`; Ubuntu `apt install aria2`, Node lấy ở nodejs.org.

- macOS: bấm đúp `chay-mac.command`. Lần đầu nếu macOS chặn: System Settings → Privacy & Security → **Open Anyway**.
- Windows: bấm đúp `chay-windows.bat`.
- Hoặc: `node server.mjs --open`

Lần đầu app hỏi Client ID, đăng nhập Google, rồi link folder. Đóng cửa sổ lệnh là tắt app; mở lại sẽ chạy tiếp phần dở.

## Nối với Google (làm 1 lần)

1. Vào [console.cloud.google.com](https://console.cloud.google.com), dùng lại project của Tủ manga (hoặc tạo project mới và bật **Google Drive API**).
2. **Google Auth Platform → Clients → Create client → Desktop app**. Chép Client ID và Client secret.
3. **Google Auth Platform → Audience → Publish app**. Để ở trạng thái Testing thì cứ 7 ngày Google lại bắt đăng nhập lại.

## Cần biết

- App xin quyền đầy đủ với Drive, vì quyền hẹp hơn không ghi được vào folder có sẵn. App chỉ tạo folder và file mới, và chỉ xoá file do chính nó vừa tải lên bị sai lệch.
- Khoá đăng nhập nằm trong `data/config.json`, đừng gửi thư mục `data/` cho ai.
- Tải xong app ngừng chia sẻ (không seed).
- Google giới hạn tải lên 750 GB mỗi ngày; quá mức app tự đợi rồi thử lại.
- Đổi cổng: biến `PORT` (web), `BT_PORT` (torrent, mặc định 6881). Đổi nơi chứa file tải: biến `DATA_DIR`.

Chạy thử tự động: `node --test test.mjs`
