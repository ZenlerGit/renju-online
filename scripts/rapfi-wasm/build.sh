#!/usr/bin/env bash
# 把 Rapfi（GPL-3.0，https://github.com/dhbloo/rapfi ，tag 250615）编译成浏览器用的 WebAssembly，
# 连同权重（rapfi-networks，CC0，用上游这个 tag 记录的版本）输出到 apps/web/public/rapfi/<tag>/。
# 需要 Emscripten（emcc / emcmake 在 PATH 里）、cmake、git、python3。重新编译、换了参数时改目录名，浏览器缓存按目录区分。
# 产物：rapfi.js + rapfi.wasm，单线程、WebAssembly SIMD（NNUE 在这个版本必须有 SIMD 才能编译；
# 浏览器要求 Chrome / 安卓 WebView 91+、iOS 16.4+）。
# 和官方网页构建的区别：不打包权重（权重按规则单独下载，见 apps/web/src/engine/），不用 closure 压缩，
# 补上单线程编译需要的 waitForIdle 宏保护（上游 9f2d3f74）。
set -euo pipefail

RAPFI_TAG=250615
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT/apps/web/public/rapfi/$RAPFI_TAG"
WORK=${WORK:-$(mktemp -d)}

git clone -q --depth 1 --branch "$RAPFI_TAG" https://github.com/dhbloo/rapfi "$WORK/rapfi"
git -C "$WORK/rapfi" submodule update -q --init --depth 1 Networks
cd "$WORK/rapfi/Rapfi"

python3 - <<'PY'
import re
p = 'search/searchthread.cpp'
s = open(p).read()
old = """void ThreadPool::waitForIdle()
{
    // Iterate all other threads and wait for them to finish
    for (auto &th : *this)
        if (th->thread.get_id() != std::this_thread::get_id())
            th->waitForIdle();
}"""
new = """void ThreadPool::waitForIdle()
{
#ifdef MULTI_THREADING
    // Iterate all other threads and wait for them to finish
    for (auto &th : *this)
        if (th->thread.get_id() != std::this_thread::get_id())
            th->waitForIdle();
#endif
}"""
assert old in s, 'waitForIdle 没找到'
open(p, 'w').write(s.replace(old, new))

for p in ('database/dbtypes.h', 'search/searchoutput.h'):
    s = open(p).read()
    if '#include <vector>' not in s:
        open(p, 'w').write('#include <vector>\n' + s)

p = 'CMakeLists.txt'
s = open(p).read()
s = s.replace('"--closure=1 "\n', '')
s = s.replace("['cwrap']", "['cwrap','FS']")
s = re.sub(r'TEXTDECODER\s*=\s*0', 'TEXTDECODER=1', s)
a = s.index('    # get the list of files to preload')
b = s.index('    set(WASM_OUTPUT_NAME "rapfi")')
s = s[:a] + s[b:]
open(p, 'w').write(s)
PY

mkdir -p "$OUT"
emcmake cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DNO_COMMAND_MODULES=ON -DNO_MULTI_THREADING=ON -DUSE_WASM_SIMD=ON >/dev/null
cmake --build build -j"$(nproc)"
cp build/rapfi-single-simd128.wasm "$OUT/rapfi.wasm"
# 胶水脚本里引用的 wasm 文件名跟着改
sed 's/rapfi-single-simd128\.wasm/rapfi.wasm/g' build/rapfi-single-simd128.js > "$OUT/rapfi.js"

# 多线程版（需要 COOP/COEP 响应头开启 SharedArrayBuffer）；支持多线程的浏览器优先用它，旧浏览器回退单线程
emcmake cmake -S . -B build-multi -DCMAKE_BUILD_TYPE=Release -DNO_COMMAND_MODULES=ON -DNO_MULTI_THREADING=OFF -DUSE_WASM_SIMD=ON >/dev/null
cmake --build build-multi -j"$(nproc)"
cp build-multi/rapfi-multi-simd128.wasm "$OUT/rapfi-multi.wasm"
# 新版 Emscripten 开子线程时用胶水脚本自己所在的地址（在我们的 Worker 里会变成 Worker 自己的地址），
# 改成优先用传进来的 mainScriptUrlOrBlob，子线程才能加载到 rapfi-multi.js
sed 's/rapfi-multi-simd128\.wasm/rapfi-multi.wasm/g; s/var pthreadMainJs=_scriptName;/var pthreadMainJs=Module["mainScriptUrlOrBlob"]||_scriptName;/' build-multi/rapfi-multi-simd128.js > "$OUT/rapfi-multi.js"
grep -q 'mainScriptUrlOrBlob' "$OUT/rapfi-multi.js" || { echo 'rapfi-multi.js 里没找到 pthreadMainJs，Emscripten 版本变了，要重新看子线程怎么加载'; exit 1; }
if [ -f build-multi/rapfi-multi-simd128.worker.js ]; then
  sed 's/rapfi-multi-simd128\.wasm/rapfi-multi.wasm/g; s/rapfi-multi-simd128\.js/rapfi-multi.js/g' build-multi/rapfi-multi-simd128.worker.js > "$OUT/rapfi-multi.worker.js"
fi

N="$WORK/rapfi/Networks"
cp "$N/classical/model210901.bin" "$N/mix9svq/mix9svqfreestyle_bsmix.bin.lz4" "$N/mix9svq/mix9svqrenju_bs15_black.bin.lz4" "$N/mix9svq/mix9svqrenju_bs15_white.bin.lz4" "$OUT/"
cp "$WORK/rapfi/Copying.txt" "$OUT/LICENSE-GPL-3.0.txt"
cp "$N/LICENSE" "$OUT/LICENSE-networks-CC0.txt"
cp "$ROOT/scripts/rapfi-wasm/NOTICE.txt" "$OUT/NOTICE.txt"
(cd "$OUT" && sha256sum rapfi*.js rapfi*.wasm *.bin *.lz4 > SHA256SUMS)
node "$ROOT/scripts/asset-index.mjs" "$OUT"
ls -la "$OUT"
