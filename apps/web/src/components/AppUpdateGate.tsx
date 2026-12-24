import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { useSite } from '../site.ts';
import { appVersion } from '../appVersion.ts';

/** App 版本低于后台设的最低版本：盖住整个页面，只能去下新包。新包的版本号从 /download/version.json 读，下载地址带它防缓存 */
export function AppUpdateGate({ children }: { children: ComponentChildren }) {
  const min = useSite().app.minVersion;
  const v = appVersion();
  const need = v !== null && min > 0 && v < min;
  const [latest, setLatest] = useState<number | null>(null);
  useEffect(() => {
    if (!need) return;
    fetch('/download/version.json', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ versionCode?: number }>) : null))
      .then((d) => setLatest(typeof d?.versionCode === 'number' ? d.versionCode : null))
      .catch(() => {});
  }, [need]);
  if (!need) return <>{children}</>;
  return (
    <div class="overlay" style={{ alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="upd-title" style={{ textAlign: 'left' }}>
        <div id="upd-title" class="bold" style={{ fontSize: '18px', textAlign: 'center' }}>需要更新 App</div>
        <span class="small muted">这个版本太旧了，新功能和修复都在新版里。点下面下载，下完会弹出安装，装好直接打开。</span>
        <span class="tiny muted">如果提示不能安装，去手机设置里允许「群弈五子棋」安装未知应用，再点一次。</span>
        <a class="btn btn-primary btn-block" href={`/download/renju.apk?v=${latest ?? min}`} download="群弈五子棋.apk">下载新版</a>
      </div>
    </div>
  );
}
