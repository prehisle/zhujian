#!/usr/bin/env bash
# 真机那一支、不带走查口子、不签名。在仓根跑。两步:
# ① `build-ios.mjs` 编 Rust;② 用 Xcode 链成一只没签名的 .app,看它真用到哪几类「苹果要你说明理由」的系统函数、清单在不在包里。
set -euxo pipefail
(cd android && npm ci --no-audit --no-fund)
(cd ios && npm ci --no-audit --no-fund)
command -v xcodegen || brew install xcodegen 2>&1 | tail -3
apple=ios/src-tauri/gen/apple
(cd $apple && mkdir -p assets Externals/arm64/release && xcodegen generate --spec project.yml)
git status --short | head -20
mkdir -p app && tar czf app/gen-apple.tgz --exclude build --exclude Externals $apple
time node scripts/build-ios.mjs
cp ios/src-tauri/target/aarch64-apple-ios/release/libapp_lib.a $apple/Externals/arm64/release/libapp.a
# 工程里那段「编 Rust」要有正在跑的 tauri 命令行陪着;库上面已经编好了 ⇒ 拿一只什么都不做的 npm 顶掉它
mkdir -p stub && printf '#!/bin/sh\nexit 0\n' > stub/npm && chmod +x stub/npm
DEVELOPER_DIR=$(ls -d /Applications/Xcode_26*.app | sort -V | tail -1)/Contents/Developer; export DEVELOPER_DIR
PATH="$PWD/stub:$PATH" xcodebuild -project $apple/zhujian-ios.xcodeproj -scheme zhujian-ios_iOS -configuration release -sdk iphoneos -arch arm64 \
  -derivedDataPath dd CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= build > xcodebuild.log 2>&1 || { tail -60 xcodebuild.log; exit 1; }
set +x
a=$(find dd/Build/Products -maxdepth 2 -name "*.app" | head -1); bin="$a/zhujian"
echo "== 包:$a"; du -sh "$a"; ls "$a"; ls -l "$bin"
plutil -lint "$a/PrivacyInfo.xcprivacy" && plutil -p "$a/PrivacyInfo.xcprivacy"
echo "== C 函数"
nm -u "$bin" | grep -E '^ *_(l|f)?stat(at|fs|vfs)?$|_fstatvfs$|getattrlist|mach_absolute_time$' || true
echo "== 类"
nm -u "$bin" | grep -E 'OBJC_CLASS_._(NSUserDefaults|NSProcessInfo|UITextInputMode)$' || true
echo "== 方法名"
otool -v -s __TEXT __objc_methname "$bin" | grep -oE '(systemUptime|standardUserDefaults|initWithSuiteName:|creationDate|modificationDate|fileModificationDate|activeInputModes)$' | sort | uniq -c || true
echo "== 键名"
nm -u "$bin" | grep -E 'NSFile(CreationDate|ModificationDate|SystemFreeSize|SystemSize)|NSURL(CreationDate|ContentModificationDate|Volume)' || true
