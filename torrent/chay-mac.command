#!/bin/bash
# Bấm đúp để chạy trên macOS (Linux: ./chay-mac.command)
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
for c in node aria2c; do
  if ! command -v $c >/dev/null; then
    echo "Máy chưa có $c. Cài Homebrew ở https://brew.sh rồi chạy: brew install node aria2"
    read -rp "Nhấn Enter để đóng."; exit 1
  fi
done
node server.mjs --open || read -rp "App dừng vì lỗi ở trên. Nhấn Enter để đóng."
