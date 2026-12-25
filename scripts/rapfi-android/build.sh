#!/usr/bin/env bash
# 把 Rapfi（GPL-3.0，https://github.com/dhbloo/rapfi ，tag 250615，和网页版 scripts/rapfi-wasm/build.sh 同一个版本，权重通用）
# 编译成安卓可执行文件，输出到 android-shell/app/src/main/jniLibs/arm64-v8a/（不进仓库，打包时现编）。
# 需要 NDK（环境变量 ANDROID_NDK）、cmake、ninja、git、python3。GitHub Actions 里由 .github/workflows/build-apk.yml 调用。
# 另外编一份静态链接的 arm64 放到 VERIFY_OUT，代码和参数一样，能直接在 arm64 Linux 上跑，给 verify.mjs 验证用。
# 文件名必须是 lib*.so，安卓才会把它打进 APK 并解压到允许执行的目录。
set -euo pipefail

RAPFI_TAG=250615
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT/android-shell/app/src/main/jniLibs/arm64-v8a"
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

# 权重和经典模型能直接读安装包里的一段，不用拷出来：<文件>.range 写着「起点 长度」时，读这个文件的这一段（App 的 EngineBridge 写）
p = 'core/iohelper.h'
s = open(p).read()
s = s.replace('#include <iostream>', '#include <filesystem>\n#include <fstream>\n#include <iostream>\n#include <sstream>', 1)
s += '''
/// 有 <path>.range（内容「起点 长度」）就把 file 的那一段读进 slice、返回 slice；没有就返回 file；读不了返回 nullptr
inline std::istream *openRange(std::ifstream &file, const std::filesystem::path &path, std::istringstream &slice)
{
    std::ifstream range(path.string() + ".range");
    if (!range)
        return &file;
    long long start = 0, length = 0;
    if (!(range >> start >> length) || start < 0 || length <= 0)
        return nullptr;
    std::string bytes(static_cast<std::size_t>(length), '\\0');
    if (!file.seekg(start) || !file.read(bytes.data(), length))
        return nullptr;
    slice.str(std::move(bytes));
    return &slice;
}
'''
open(p, 'w').write(s)
for p, old, new in (
    ('eval/weightloader.h', 'auto weight = loader.load(fileStream, loadArgs);',
     'std::istringstream rangeStream;\n    std::istream *in = openRange(fileStream, filepath, rangeStream);\n    if (!in)\n        return nullptr;\n    auto weight = loader.load(*in, loadArgs);'),
    ('command/command.cpp', 'if (Config::loadModel(modelFile))',
     'std::istringstream rangeStream;\n        std::istream *in = openRange(modelFile, modelPath, rangeStream);\n        if (in && Config::loadModel(*in))'),
):
    s = open(p).read()
    assert s.count(old) == 1, p + ' 变了'
    open(p, 'w').write(s.replace(old, new))
PY

# build <输出文件> <cmake 参数…>
build() {
  local out=$1
  shift
  local dir
  dir=$(mktemp -d "$WORK/build-XXXX")
  cmake -S . -B "$dir" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-26 -DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON \
    -DCMAKE_BUILD_TYPE=Release -DNO_COMMAND_MODULES=ON -DENABLE_LTO=ON "$@"
  cmake --build "$dir"
  mkdir -p "$(dirname "$out")"
  "$ANDROID_NDK"/toolchains/llvm/prebuilt/*/bin/llvm-strip --strip-all -o "$out" "$dir/pbrain-rapfi"
}

# arm64 两份：NEON DotProd 快得多，但 2018 年以前的芯片没有这种指令，壳启动时看 CPU 支不支持再选
build "$OUT/librapfi-engine.so" -DUSE_NEON=ON
build "$OUT/librapfi-engine-dotprod.so" -DUSE_NEON=ON -DUSE_NEON_DOTPROD=ON
build "$VERIFY_OUT/neon" -DUSE_NEON=ON -DCMAKE_EXE_LINKER_FLAGS=-static
build "$VERIFY_OUT/neon-dotprod" -DUSE_NEON=ON -DUSE_NEON_DOTPROD=ON -DCMAKE_EXE_LINKER_FLAGS=-static
ls -la "$OUT" "$VERIFY_OUT"
