#!/usr/bin/env bash
# 编译认得「墙」的 Rapfi（GPL-3.0）给搅局的机器人用：墙谁都不能下，和棋盘边缘一样隔断经过它的线，往后推算时也算在内。
# 源码：https://github.com/ZenlerGit/rapfi 的 walls-0.43 分支（上游 dhbloo/rapfi 3c94c2a，即 0.43.02，加上墙；说明见它的 walls/README.md）。
# 输出到 apps/web/public/rapfi/walls-1/，重新编译就把目录名往上加，并改 apps/web/src/engine/files.ts 的 WALLS_DIR。
# 需要 Emscripten 7（emcmake 在 PATH 里）、cmake、git、python3。NET 指向 0.43 格式的经典模型所在目录（rapfi-networks，CC0）。
set -euo pipefail

COMMIT=d16314139f7966dceea4d21ffcf4f10d4e9e42c5
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT/apps/web/public/rapfi/walls-1"
SRC=${SRC:-https://github.com/ZenlerGit/rapfi}
: "${NET:?指向放 model210901.bin 的目录}"
WORK=${WORK:-$(mktemp -d)}

git clone -q "$SRC" "$WORK/rapfi" -c core.autocrlf=false
git -C "$WORK/rapfi" checkout -q "$COMMIT"
cd "$WORK/rapfi/Rapfi"

python3 - <<'PY'
def edit(p, *pairs):
    s = open(p).read()
    for old, new in pairs:
        assert s.count(old) == 1, (p, old)
        s = s.replace(old, new)
    open(p, 'w').write(s)

# 搅局一盘的禁点可能超过 10 个
edit('command/gomocup.cpp', ('constexpr size_t MAX_WALLS = 10;', 'constexpr size_t MAX_WALLS = 225;'))
for p in ('database/dbtypes.h', 'search/searchoutput.h'):
    s = open(p).read()
    if '#include <vector>' not in s:
        open(p, 'w').write('#include <vector>\n' + s)
# 不用 closure 压缩，不打包权重
edit('CMakeLists.txt', ('"--closure=1 "\n', ''), ("['cwrap']", "['cwrap','FS']"))
s = open('CMakeLists.txt').read()
a = s.index('    # get the list of files to preload')
b = s.index('    set(WASM_OUTPUT_NAME "rapfi")')
open('CMakeLists.txt', 'w').write(s[:a] + s[b:])
PY

build() { # 目录 是否单线程
  emcmake cmake -S . -B "$1" -DCMAKE_BUILD_TYPE=Release -DNO_COMMAND_MODULES=ON -DNO_MULTI_THREADING="$2" -DUSE_WASM_SIMD=ON >"$1.log" 2>&1
  cmake --build "$1" -j"$(($(nproc) / 2))" >>"$1.log" 2>&1 || { grep -m5 'error' "$1.log"; exit 1; }
}
build build-single ON &
A=$!
build build-multi OFF &
B=$!
wait $A
wait $B

mkdir -p "$OUT"
cp build-single/rapfi-single-simd128.wasm "$OUT/rapfi.wasm"
sed 's/rapfi-single-simd128\.wasm/rapfi.wasm/g' build-single/rapfi-single-simd128.js >"$OUT/rapfi.js"
cp build-multi/rapfi-multi-simd128.wasm "$OUT/rapfi-multi.wasm"
# 子线程用传进来的地址加载胶水脚本，和 scripts/rapfi-wasm/build.sh 一样
sed 's/rapfi-multi-simd128\.wasm/rapfi-multi.wasm/g; s/var pthreadMainJs=_scriptName;/var pthreadMainJs=Module["mainScriptUrlOrBlob"]||_scriptName;/' build-multi/rapfi-multi-simd128.js >"$OUT/rapfi-multi.js"
grep -q 'mainScriptUrlOrBlob' "$OUT/rapfi-multi.js"
cp "$NET/model210901.bin" "$OUT/"
cp ../Copying.txt "$OUT/LICENSE-GPL-3.0.txt"
cp "$ROOT/apps/web/public/rapfi/250615/LICENSE-networks-CC0.txt" "$OUT/"
cp "$ROOT/scripts/rapfi-walls/NOTICE.txt" "$OUT/"
(cd "$OUT" && sha256sum rapfi*.js rapfi*.wasm *.bin >SHA256SUMS)
ls -la "$OUT"
