#!/usr/bin/env bash
# ios/ 那层壳编成模拟器能跑的一只(带走查口子)。在仓根跑。
set -euxo pipefail
here="$PWD"
(cd android && npm ci --no-audit --no-fund)
(cd ios && npm ci --no-audit --no-fund && npx tsc --noEmit)
command -v xcodegen || brew install xcodegen 2>&1 | tail -3
(cd ios/src-tauri/gen/apple && mkdir -p assets Externals && xcodegen generate --spec project.yml)
time node scripts/build-ios.mjs --sim
app=$(find ios/src-tauri/gen/apple/build -maxdepth 5 -name "*.app" | head -1)
du -sh "$app"
find "$app" -name "InfoPlist.strings" -print -exec plutil -p {} \;
plutil -p "$app/Info.plist"
mkdir -p app
ditto -c -k --keepParent "$app" app/zhujian-sim.zip
cp ios/src-tauri/Cargo.lock app/
tar czf app/gen-apple.tgz --exclude build --exclude Externals ios/src-tauri/gen/apple
git status --short | head -40
