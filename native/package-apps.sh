#!/bin/bash

set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
build="$root/native/.build/debug"
app="$root/dist/Record Replay Fixture.app"

swift build --package-path "$root/native"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp "$build/record-replay-fixture" "$app/Contents/MacOS/Record Replay Fixture"
cp "$build/record-replay-fixture-driver" "$app/Contents/MacOS/Record Replay Fixture Driver"

cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>Record Replay Fixture</string>
  <key>CFBundleIdentifier</key>
  <string>org.openrecordreplay.fixture</string>
  <key>CFBundleName</key>
  <string>Record Replay Fixture</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
chmod +x "$root/bin/open-record-replay-mcp"
echo "$app"
