#!/usr/bin/env bash
# 本机起的同步服务器(配对试验用,不碰官方那两台)。在仓根跑。
set -euxo pipefail
here="$PWD"
cd server
time cargo build --release
mkdir -p "$here/app"
cp target/release/zhujian-syncd "$here/app/zhujian-syncd"
