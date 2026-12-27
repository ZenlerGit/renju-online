import { useEffect, useRef, useState } from 'preact/hooks';
import { inAndroidApp, inWeChat } from './Invite.tsx';

/**
 * 页面最上面的一条（可关）：
 * - 安卓手机的浏览器里、装了 App：「在 App 中打开」，拉起 App 并打开同一页。
 * 关掉以后这次打开不再出现（sessionStorage）。
 *
 * 知道装没装 App：Chrome 有 getInstalledRelatedApps（网站 manifest 的 related_applications + App 的 asset_statements 互相认），
 * 查到装了才显示。别的浏览器查不了，就照常显示，点了 2.5 秒还没离开页面，说明多半没装，换成下载按钮。
 * 微信开放标签（wx-open-launch-app）以后做，见 docs/规划-分享与拉起App.md。
 */
const OFF_KEY = 'renju.openbar.off';
/** 正式站是 qunyi:// 和正式包；测试环境（带端口）是测试包 */
const TEST = location.port !== '';
const SCHEME = TEST ? 'qunyitest' : 'qunyi';
const PACKAGE = TEST ? 'je.qd.herzking.renju.test' : 'je.qd.herzking.renju';

type Kind = 'wechat' | 'app' | null;

type RelatedNav = Navigator & { getInstalledRelatedApps?: () => Promise<{ id?: string }[]> };

const isAndroid = () => /Android/i.test(navigator.userAgent);
const standalone = () => !!window.matchMedia?.('(display-mode: standalone)').matches;

function closed(): boolean {
  try {
    return sessionStorage.getItem(OFF_KEY) === '1';
  } catch {
    return false;
  }
}

/** 拉起 App 的网址：Chrome 用 intent:（官方推荐，指定包名），别的浏览器用自定义协议 */
function appUrl(chrome: boolean): string {
  const path = location.pathname + location.search;
  return chrome ? `intent://open${path}#Intent;scheme=${SCHEME};package=${PACKAGE};end` : `${SCHEME}://open${path}`;
}

export function OpenBar() {
  const [kind, setKind] = useState<Kind>(null);
  /** 能查装没装：查到了才显示，用 intent: 拉起 */
  const [checked, setChecked] = useState(false);
  const [noApp, setNoApp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (closed() || inAndroidApp() || standalone()) return;
    if (inWeChat()) return;
    if (!isAndroid()) return;
    const nav = navigator as RelatedNav;
    if (TEST || !nav.getInstalledRelatedApps) return setKind('app');
    void nav
      .getInstalledRelatedApps()
      .then((apps) => {
        if (!apps.some((a) => a.id === PACKAGE)) return;
        setChecked(true);
        setKind('app');
      })
      .catch(() => setKind('app'));
  }, []);

  // 占满一屏的页面（房间）用 --app-h：网页区的高度，手机浏览器的上下栏不算在里面，放大页面和弹键盘时不变
  useEffect(() => {
    const fit = () => document.documentElement.style.setProperty('--app-h', `${document.documentElement.clientHeight}px`);
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // 房间按 --open-bar-h 让出这一条的高度
  useEffect(() => {
    const h = kind ? (ref.current?.offsetHeight ?? 0) : 0;
    document.documentElement.style.setProperty('--open-bar-h', `${h}px`);
  }, [kind, noApp]);

  if (!kind) return null;

  const close = () => {
    try {
      sessionStorage.setItem(OFF_KEY, '1');
    } catch {
      /* 存不了就只关这一页 */
    }
    setKind(null);
  };

  const open = () => {
    setNoApp(false);
    let left = false;
    const onLeave = () => {
      left = true;
    };
    window.addEventListener('blur', onLeave, { once: true });
    document.addEventListener('visibilitychange', onLeave, { once: true });
    location.href = appUrl(checked);
    if (checked) return;
    window.setTimeout(() => {
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('visibilitychange', onLeave);
      if (!left && document.visibilityState === 'visible') setNoApp(true);
    }, 2500);
  };

  return (
    <div class="open-bar" role="status" ref={ref}>
      {kind === 'wechat' ? (
        <>
          <span class="open-bar-text">点右上角 ··· 在浏览器打开</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M7 17L17 7M9 7h8v8" />
          </svg>
        </>
      ) : noApp ? (
        <>
          <span class="open-bar-text">没打开？可能还没装 App</span>
          <a class="btn btn-sm btn-primary" href="/download/renju.apk" download="群弈五子棋.apk">
            下载
          </a>
        </>
      ) : (
        <button class="btn btn-sm btn-primary open-bar-go" onClick={open}>
          在 App 中打开
        </button>
      )}
      <button class="icon-btn open-bar-x" aria-label="关闭" onClick={close}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
