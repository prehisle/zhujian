#!/usr/bin/env bash
# 拿编好的包走查。用法 walkall.sh <zh|en|pad|pair|gesture|photo|shots-phone|shots-pad>(在放着 app/zhujian-sim.zip 的目录里)
set -uxo pipefail
X=$(ls -d /Applications/Xcode_26*.app | sort -V | tail -1); sudo xcode-select -s "$X"
sw_vers; xcodebuild -version; xcrun simctl list runtimes | grep iOS; sysctl -n hw.ncpu hw.memsize
mkdir -p unpacked out && ditto -x -k app/zhujian-sim.zip unpacked
app=$(find "$PWD/unpacked" -maxdepth 1 -name "*.app" | head -1)
if [ "$1" = zh ] || [ "$1" = en ] || [ "$1" = pad ] || [ "$1" = photo ]; then
  mkdir -p axe && curl -fsSL --retry 4 -o axe/a.tgz https://github.com/cameroncooke/AXe/releases/download/v1.8.0/AXe-macOS-v1.8.0-universal.tar.gz && echo "7b76340b72e90d0f211bc7c4636f15009076eff07acef2f2b632b175debd8834  axe/a.tgz" | shasum -a 256 -c && tar -xzf axe/a.tgz -C axe
  AXE=$(find "$PWD/axe" -type f -name axe | head -1); export AXE; "$AXE" --version
fi
case "$1" in
  zh) node walk.mjs "iPhone 17" zh light "$app" out/zh-17 ;;
  en) node walk.mjs "iPhone 16e" en dark "$app" out/en-16e ;;
  pad) node walk.mjs "iPad (A16)" zh light "$app" out/zh-pad ;;
  pair) chmod +x app/zhujian-syncd; node pair.mjs "$app" "$PWD/app/zhujian-syncd" out/pair ;;
  photo) node photo.mjs "iPhone 17" zh "$app" out/photo ;;
  shots-phone) for l in zh en; do node shots.mjs "iPhone 17" $l "$app" out/iphone-$l; done ;;
  shots-pad) for l in zh en; do node shots.mjs "iPad Pro 13-inch (M5)|iPad Pro 13-inch (M4)" $l "$app" out/ipad-$l; done ;;
  gesture) command -v xcodegen || brew install xcodegen 2>&1 | tail -3
      node gesture.mjs "iPhone 17" "$app" out/gesture ;;
esac
exit 0
