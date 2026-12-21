# Rapfi 多线程 WASM 调试交接

## 当前目标
让浏览器端复盘「AI 分析这一步」优先使用多线程 Rapfi WASM（`rapfi-multi.js` / `rapfi-multi.wasm`），并在不支持 `SharedArrayBuffer` / 未开启跨源隔离（如部分旧浏览器或微信 WebView）时自动回退单线程版。

## 已完成的部分

### 1. 后端与管理后台
- `packages/core/src/site.ts`：`SiteBots` 新增 `analysisNbest: number`（默认 `3`）。
- `apps/server/src/site.ts`：校验 `analysisNbest`（范围 `1–5`）。
- `apps/web/src/pages/Admin.tsx`：新增「复盘分析候选点数量」配置项（`1–5`）。

### 2. 跨源隔离响应头
- `apps/web/vite.config.ts`：已添加 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: require-corp`。
- `deploy/nginx-renju.conf`：`location /` 已添加上述 `COOP` / `COEP` 响应头。

### 3. WASM 编译脚本与产物（Emscripten 7.0.5）
- `scripts/rapfi-wasm/build.sh` 已包含：
  - 单线程版（`-DNO_MULTI_THREADING=ON -DUSE_WASM_SIMD=ON`）
  - 多线程版（`-DNO_MULTI_THREADING=OFF -DUSE_WASM_SIMD=ON`）
  - 自动补丁：
    - `search/searchthread.cpp`：`ThreadPool::waitForIdle()` 增加 `#ifdef MULTI_THREADING`
    - `database/dbtypes.h` 与 `search/searchoutput.h`：顶部补 `#include <vector>`（兼容 Emscripten 7.0.5 libc++）
    - `CMakeLists.txt`：`TEXTDECODER=0` 改为 `TEXTDECODER=1`（Emscripten 7.0.5 已移除 `TEXTDECODER=0`）
- **已成功编译并输出到 `apps/web/public/rapfi/250615/`**：
  - `rapfi-multi.js`：`94,765` B（新版 Emscripten 7.0.5 未生成独立的 `rapfi-multi.worker.js`，pthread worker 已内联）
  - `rapfi-multi.wasm`：`1,134,584` B
  - `rapfi.js`：`75,271` B
  - `rapfi.wasm`：`1,161,789` B
  - `mix9svq*.bin.lz4`、`model210901.bin`、`SHA256SUMS` 均已更新

### 4. 前端引擎加载与进度/模式标记
- `apps/web/src/engine/files.ts`：
  - 新增 `MULTI_SCRIPT`、`MULTI_WASM`、`threadsSupported()`、`recommendedThreads()`、`hasMultiEngine()`、`engineFiles(rule, multi)`。
  - `FILE_BYTES` 已更新为上述 4 个文件的精确字节数。
- `apps/web/src/engine/analyze.ts`：
  - 新增 `init` 阶段进度、15s 启动超时、`maxSeconds + 8`s 看门狗超时、`AbortSignal`（点「停止」返回最新一层候选点）。
  - 新增 `getEngineModeLabel()`（显示 `多线程 · N核` / `单线程（未部署多线程版）` / `单线程（未开跨源隔离）`）。
  - `engineFor` 调用 `hasMultiEngine()` 自动选单/多线程，并通过 `ToWorker.scriptUrl` 把 `/rapfi/250615/<script>` 绝对 URL 传进 Worker。
  - `eng.worker.onerror` 已改为透出 `ev.message`。
- `apps/web/src/components/Study.tsx`：
  - 复盘分析增加进度条、停止/继续分析按钮，以及引擎模式标记显示。
  - 传入后台配置的 `site.bots.analysisNbest ?? 3`。

## 已做过的尝试与排查过程

1. **单线程卡死（已解决）**：
   - 原来在 `rapfi.worker.ts` 的 `onReceiveStdout` 里重入调用 `engine.sendCommand('STOP')`，导致单线程 WASM 死锁。已移除，改用 `config.toml` 中的 `num_iteration_after_mate = 2` 让引擎自行停止。
2. **Emscripten 7.0.5 编译报错（已解决）**：
   - `database/dbtypes.h` 和 `search/searchoutput.h` 缺 `#include <vector>` → 已在 `build.sh` 自动补上。
   - 链接阶段 `#error "TEXTDECODER must be either 1 or 2"` → 已在 `build.sh` 将 `TEXTDECODER=0` 替换为 `TEXTDECODER=1`。
3. **启动报 `引擎启动失败`（已解决）**：
   - 原因：`rapfi-multi.js` 通过 `new Function(msg.script)` 在 Worker 中执行，`_scriptName` 为 `undefined`。
   - 改法：主线程传入 `scriptUrl` 作为 `mainScriptUrlOrBlob`。
4. **启动报 `CompileError: expected magic word 00 61 73 6d, found 3c 21 64 6f`（已解决）**：
   - 原因：Emscripten 实例化阶段拉取 `rapfi-multi.wasm` 路径错误，命中 SPA 兜底返回 `index.html`（`<!do`）。
   - 改法：在 `rapfi.worker.ts` 传给 `Rapfi(...)` 的参数中增加 `locateFile: (p: string) => new URL(p, msg.scriptUrl).href`。
5. **瞬间搜索完且所有点胜率都是 50%（已定位并改完异步等待）**：
   - 原因：多线程 `rapfi-multi` 执行 `sendCommand('YXNBEST ...')` 后未同步阻塞返回结果，`lines` 为空；原 `analyze.ts` 第 296 行静默回退到 `localAnalyze`（固定返回 `winrate: 0.5`）。
   - 排查：在 `rapfi.worker.ts` 增加空结果诊断，确认报 `引擎未返回结果（stdout/stderr 为空）`。
   - 改法：将 `rapfi.worker.ts` 改为在 `onLine` 收到最终落点行 `x,y`（`parseMoveLine(line) !== null`）时调用 `finishAnalyze()`，兼容同步（单线程）与异步（多线程）两种模式；同时处理 `ERROR` 行。

## 12-21 处理结果

- 「Uncaught [object ErrorEvent]」是子线程加载错了文件：胶水脚本用 `new Function` 塞进 module Worker 里跑，Emscripten 开子线程时用的是 Worker 自己的地址，子线程加载失败。
- 改法照五子棋计算器（dhbloo/gomoku-calculator 的 src/ai/engine.js）：支持多线程时直接在页面里用 `<script>` 加载 `rapfi-multi.js` 并调用 `Rapfi()`，它的 main() 在自己的子线程里，命令送进去立刻返回，不卡界面；不支持时才把单线程版放进 Worker。见 `engine/mainThread.ts`、`engine/host.ts`。
- `INFO threads N` 引擎不认，会报 `ERROR Unknown command` 后卡住，已删；线程数由 config.toml 的 `default_thread_num` 设。
- 旧的 `rapfi-multi.js` 留在浏览器 Cache Storage 里，换了文件也不生效：`files.ts` 加了 `ENGINE_REV`，同目录重编时加 1。

## 原来的卡点（已处理，留作记录）

刷新后点击「AI 分析这一步」，报错：
```
引擎出错了：Uncaught [object ErrorEvent]
```
这是 **Emscripten pthread 子线程**把异常转发到主 Worker 时被转成字符串的结果。

### 建议接手排查方向
1. **在浏览器 / headless Chrome 中捕获真实 Console 错误**：看 `Uncaught [object ErrorEvent]` 的 `filename`、`lineno`、`message` 或调用栈。
2. **检查 `rapfi-multi.js` 的加载方式**：目前主 Worker (`type: 'module'`) 用 `new Function(msg.script)` 执行 `rapfi-multi.js`，而子线程 pthread 是 `new Worker(mainScriptUrlOrBlob)` 以 classic worker 直接加载 `rapfi-multi.js`。确认这种混用方式在 Emscripten 7.0.5 下是否导致 pthread `onmessage` / `load` 失败（可参考 `dhbloo/gomoku-calculator` 直接用 `new Worker(scriptUrl)` 或 classic worker `importScripts` 的加载方式）。
3. **验证 `INFO threads N` 与 `config.toml` `default_thread_num`**：确认多线程版初始化阶段是否因为 `num_threads` / `ALLOW_MEMORY_GROWTH`（编译时有 `-pthread + ALLOW_MEMORY_GROWTH` 警告）导致子线程抛错。
4. **本地验证命令**：
   - `npm run typecheck`
   - `npm test`
   - 启动前端访问 `/study` 摆两步后点击「AI 分析这一步」复现。
