#!/usr/bin/env bash
# 把 Rapfi（GPL-3.0，https://github.com/dhbloo/rapfi ，tag 250615，和网页版 scripts/rapfi-wasm/build.sh 同一个版本，权重通用）
# 编译成安卓可执行文件，输出到 android-shell/app/src/main/jniLibs/<abi>/。
# 需要 NDK（环境变量 ANDROID_NDK）、cmake、ninja、git、python3。GitHub Actions 里由 .github/workflows/build-android-engine.yml 调用。
# 另外编一份静态链接的 arm64 放到 VERIFY_OUT，代码和参数一样，能直接在 arm64 Linux 上跑，给 verify.mjs 验证用。
# 文件名必须是 lib*.so，安卓才会把它打进 APK 并解压到允许执行的目录。
set -euo pipefail

RAPFI_TAG=250615
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT/android-shell/app/src/main/jniLibs"
WORK=${WORK:-$(mktemp -d)}
VERIFY_OUT=${VERIFY_OUT:-$WORK/verify}

git clone -q --depth 1 --branch "$RAPFI_TAG" https://github.com/dhbloo/rapfi "$WORK/rapfi"
cd "$WORK/rapfi/Rapfi"

python3 - <<'PY'
for p in ('database/dbtypes.h', 'search/searchoutput.h'):
    s = open(p).read()
    if '#include <vector>' not in s:
        open(p, 'w').write('#include <vector>\n' + s)

# 安卓的 pthread 在 libc 里，没有单独的库可以链接
p = 'CMakeLists.txt'
s = open(p).read()
old = 'if(NO_MULTI_THREADING AND NO_COMMAND_MODULES)'
assert s.count(old) == 1, 'CMakeLists.txt 变了'
open(p, 'w').write(s.replace(old, 'if(ANDROID)\n            target_link_libraries(rapfi PRIVATE atomic)\n        elseif(NO_MULTI_THREADING AND NO_COMMAND_MODULES)'))
PY

# build <输出目录> <abi> <输出文件名> <cmake 参数…>
build() {
  local out=$1 abi=$2 name=$3
  shift 3
  local dir
  dir=$(mktemp -d "$WORK/build-XXXX")
  cmake -S . -B "$dir" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$abi" -DANDROID_PLATFORM=android-26 -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON \
    -DCMAKE_BUILD_TYPE=Release -DNO_COMMAND_MODULES=ON -DENABLE_LTO=ON "$@"
  cmake --build "$dir"
  mkdir -p "$out"
  "$ANDROID_NDK"/toolchains/llvm/prebuilt/*/bin/llvm-strip --strip-all -o "$out/$name" "$dir/pbrain-rapfi"
}

# arm64 两份：NEON DotProd 快得多，但 2018 年以前的芯片没有这种指令，壳启动时看 CPU 支不支持再选
build "$OUT/arm64-v8a" arm64-v8a librapfi-engine.so -DUSE_NEON=ON
build "$OUT/arm64-v8a" arm64-v8a librapfi-engine-dotprod.so -DUSE_NEON=ON -DUSE_NEON_DOTPROD=ON
build "$VERIFY_OUT" arm64-v8a neon -DUSE_NEON=ON -DCMAKE_EXE_LINKER_FLAGS=-static
build "$VERIFY_OUT" arm64-v8a neon-dotprod -DUSE_NEON=ON -DUSE_NEON_DOTPROD=ON -DCMAKE_EXE_LINKER_FLAGS=-static
# x86_64 只给电脑上的安卓模拟器测试用，正式 APK 不带
build "$OUT/x86_64" x86_64 librapfi-engine.so -DUSE_SSE=ON

(cd "$OUT" && sha256sum */*.so > "$ROOT/scripts/rapfi-android/SHA256SUMS")
ls -la "$OUT"/*
