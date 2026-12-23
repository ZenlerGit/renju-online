#!/usr/bin/env bash
# 把 Rapfi（GPL-3.0，https://github.com/dhbloo/rapfi ，tag 250615，和网页版 scripts/rapfi-wasm/build.sh 同一个版本，权重通用）
# 编译成安卓可执行文件，输出到 android-shell/app/src/main/jniLibs/<abi>/。
# 需要 NDK（环境变量 ANDROID_NDK）、cmake、ninja、git、python3。GitHub Actions 里由 .github/workflows/build-android-engine.yml 调用。
# 静态链接：不依赖手机系统库的版本，编出来的 arm64 文件也能直接在 arm64 Linux 上跑（见 verify.mjs）。
# 文件名必须是 lib*.so，安卓才会把它打进 APK 并解压到允许执行的目录。
set -euo pipefail

RAPFI_TAG=250615
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT/android-shell/app/src/main/jniLibs"
WORK=${WORK:-$(mktemp -d)}

git clone -q --depth 1 --branch "$RAPFI_TAG" https://github.com/dhbloo/rapfi "$WORK/rapfi"
cd "$WORK/rapfi/Rapfi"

python3 - <<'PY'
for p in ('database/dbtypes.h', 'search/searchoutput.h'):
    s = open(p).read()
    if '#include <vector>' not in s:
        open(p, 'w').write('#include <vector>\n' + s)

# 安卓的 pthread 和 atomic 在 libc 里，没有单独的库可以链接
p = 'CMakeLists.txt'
s = open(p).read()
old = 'if(NO_MULTI_THREADING AND NO_COMMAND_MODULES)'
assert s.count(old) == 1, 'CMakeLists.txt 变了'
open(p, 'w').write(s.replace(old, 'if(ANDROID OR (NO_MULTI_THREADING AND NO_COMMAND_MODULES))'))
PY

# build <abi> <输出文件名> <指令集参数…>
build() {
  local abi=$1 name=$2
  shift 2
  local dir="$WORK/build-$abi-$name"
  cmake -S . -B "$dir" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-26 -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON \
    -DCMAKE_BUILD_TYPE=Release -DNO_COMMAND_MODULES=ON -DENABLE_LTO=ON "$@"
  cmake --build "$dir"
  mkdir -p "$OUT/$abi"
  "$ANDROID_NDK"/toolchains/llvm/prebuilt/*/bin/llvm-strip --strip-all -o "$OUT/$abi/$name" "$dir/pbrain-rapfi"
}

# arm64 两份：NEON DotProd 快得多，但 2018 年以前的芯片没有这种指令，壳启动时看 CPU 支不支持再选
build arm64-v8a librapfi-engine.so -DUSE_NEON=ON
build arm64-v8a librapfi-engine-dotprod.so -DUSE_NEON=ON -DUSE_NEON_DOTPROD=ON
# x86_64 只给电脑上的安卓模拟器测试用，正式 APK 不带
build x86_64 librapfi-engine.so -DUSE_SSE=ON

(cd "$OUT" && sha256sum */*.so > "$ROOT/scripts/rapfi-android/SHA256SUMS")
ls -la "$OUT"/*
