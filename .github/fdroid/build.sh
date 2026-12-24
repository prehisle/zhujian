#!/bin/bash
# 在 F-Droid 的编译机镜像里,照它自己的步骤(fdroiddata 的 `.gitlab-ci.yml`,`fdroid build` 那一格)只编朱简一个。
# 用法:VERSION=0.3.47 CODE=3047 COMMIT=<40 位> bash .github/fdroid/build.sh <产物目录>
# ⚠ 路径(/home/vagrant/build/…)也是产物的一部分:换个目录编,Rust 那只 .so 就差字节,F-Droid 那边比不上。
set -exo pipefail
APP=app.zhujian.notebook; OUT=$(realpath -m "$1"); KIT=$(cd "$(dirname "$0")" && pwd); WORK=/data-dir
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$CODE" =~ ^[0-9]+$ && "$COMMIT" =~ ^[0-9a-f]{40}$ ]]
test -n "$fdroidserver" || source /etc/profile.d/bsenv.sh
export ANDROID_HOME=${ANDROID_HOME:-/opt/android-sdk}

mkdir -p "$OUT" $WORK/{build,logs,tmp,unsigned,srclibs,metadata}; cd $WORK
# 配方里 Binaries 指向我们签好的那只 —— 现在正要编的就是它,编之前不存在,这一行得拿掉。
sed -e "s/__VERSION__/$VERSION/; s/__CODE__/$CODE/; s/__COMMIT__/$COMMIT/; /^Binaries:/d" "$KIT/recipe.yml" > metadata/$APP.yml
printf 'sdk_path: %s\n' "$ANDROID_HOME" > config.yml; chmod 600 config.yml

apt-get update -qq
apt-get install -y -qq sudo openjdk-21-jdk-headless
update-alternatives --set java /usr/lib/jvm/java-21-openjdk-amd64/bin/java
sdkmanager "platform-tools" "build-tools;31.0.0" "build-tools;36.0.0"
rm -rf "$fdroidserver"
git clone -q --shallow-since=2026-07-13 https://gitlab.com/fdroid/fdroidserver.git "$fdroidserver"
git -C "$fdroidserver" log -1 --format='fdroidserver %h %cs'
git -C "$home_vagrant/gradlew-fdroid" pull -q
export PATH="$fdroidserver:$PATH" PYTHONPATH="$fdroidserver:$fdroidserver/examples" PYTHONUNBUFFERED=true serverwebroot=/tmp

mkdir -p "$home_vagrant"/{.android,.gradle,metadata}
ln -s $WORK/tmp "$home_vagrant/tmp"; ln -s $WORK/srclibs "$home_vagrant/srclibs"
export GRADLE_USER_HOME=$home_vagrant/.gradle
cp -R build "$home_vagrant/build"; cp metadata/$APP.yml "$home_vagrant/metadata/"; cp config.yml "$home_vagrant/config.yml"
chown -R vagrant "$home_vagrant" $WORK
cd "$home_vagrant"
fdroid="sudo --preserve-env --user vagrant env PATH=$fdroidserver:$(sudo --user vagrant -i printenv PATH) env PYTHONPATH=$fdroidserver:$fdroidserver/examples env PYTHONUNBUFFERED=true env TERM=${TERM:-dumb} env HOME=$home_vagrant fdroid"

(unset CI; $fdroid build --verbose --test --refresh-scanner --on-server --no-tarball $APP:"$CODE")
apk=$WORK/tmp/${APP}_$CODE.apk
apt-get install -y -qq sudo # fdroid build 收尾时会把 sudo 卸掉
$fdroid scanner --verbose --exit-code "$apk"
cp "$apk" "$OUT/unsigned.apk"; sha256sum "$OUT/unsigned.apk"
