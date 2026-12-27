#!/data/data/com.termux/files/usr/bin/bash
# Cài (hoặc cập nhật) app trên Android, chạy trong Termux. Chạy lại lần nữa là cập nhật, dữ liệu trong data/ giữ nguyên.
main() {
  set -e
  if [ -z "$PREFIX" ] || ! command -v pkg >/dev/null; then echo "Lệnh này chỉ dùng trong app Termux trên Android."; exit 1; fi
  local app="$HOME/torrent-len-drive" repo=https://raw.githubusercontent.com/luciuslearning-afk/doc-bao base='' ref f
  local opt=(-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold)

  echo "== 1/3 Cài Node.js và aria2 (vài phút)"
  export DEBIAN_FRONTEND=noninteractive
  pkg update "${opt[@]}" </dev/null
  pkg upgrade "${opt[@]}" </dev/null
  pkg install "${opt[@]}" nodejs-lts aria2 </dev/null

  echo "== 2/3 Tải app"
  mkdir -p "$app"
  local tmp; tmp=$(mktemp -d)
  for ref in main claude/festive-noether-aw0piy; do
    if curl -fsSL -o "$tmp/server.mjs" "$repo/$ref/torrent/server.mjs" 2>/dev/null; then base="$repo/$ref/torrent"; break; fi
  done
  [ -n "$base" ] || { echo "Không tải được app, kiểm tra mạng rồi chạy lại."; exit 1; }
  for f in drive.mjs index.html; do curl -fsSL -o "$tmp/$f" "$base/$f"; done
  mv "$tmp"/server.mjs "$tmp"/drive.mjs "$tmp"/index.html "$app/"
  rmdir "$tmp"

  echo "== 3/3 Tạo lệnh torrent"
  cat > "$PREFIX/bin/torrent" <<'R'
#!/data/data/com.termux/files/usr/bin/bash
# Giữ máy không ngủ khi app đang chạy, tắt app thì thả ra
termux-wake-lock 2>/dev/null
trap 'termux-wake-unlock 2>/dev/null' EXIT
trap : INT TERM HUP
node "$HOME/torrent-len-drive/server.mjs" --open
R
  chmod 700 "$PREFIX/bin/torrent"
  mkdir -p "$HOME/.shortcuts" && ln -sf "$PREFIX/bin/torrent" "$HOME/.shortcuts/Torrent lên Drive"
  echo
  echo "Xong. Từ giờ mở Termux, gõ: torrent"
}
main
