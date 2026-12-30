import { useEffect, useRef, useState } from 'preact/hooks';
import { inAndroidApp, inWeChat } from './Invite.tsx';

/**
 * 页面最上面的一条（可关）：安卓手机的浏览器里，查到装了 App 才显示「在 App 中打开」，拉起 App 并打开同一页。
 * 关掉以后这次打开不再出现（sessionStorage）。
 *
 * 用 Chrome 的 getInstalledRelatedApps 查：网站 manifest 的 related_applications 和 App 的 asset_statements 互相认才查得到。
 * 查不了的浏览器不显示。
 */
const OFF_KEY = 'renju.openbar.off';
/** 测试环境（带端口）对应测试包，协议和包名都不一样 */
const TEST = location.port !== '';
const SCHEME = TEST ? 'qunyitest' : 'qunyi';
const PACKAGE = TEST ? 'je.qd.herzking.renju.test' : 'je.qd.herzking.renju';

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

/** 拉起 App 的网址，指定包名（Chrome 官方推荐的写法） */
const appUrl = () => `intent://open${location.pathname}${location.search}#Intent;scheme=${SCHEME};package=${PACKAGE};end`;

export function OpenBar() {
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (closed() || inAndroidApp() || standalone() || inWeChat() || !isAndroid()) return;
    void (navigator as RelatedNav)
      .getInstalledRelatedApps?.()
      .then((apps) => setShow(apps.some((a) => a.id === PACKAGE)))
      .catch(() => undefined);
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
    const h = show ? (ref.current?.offsetHeight ?? 0) : 0;
    document.documentElement.style.setProperty('--open-bar-h', `${h}px`);
  }, [show]);

  if (!show) return null;

  const close = () => {
    try {
      sessionStorage.setItem(OFF_KEY, '1');
    } catch {
      /* 存不了就只关这一页 */
    }
    setShow(false);
  };

  return (
    <div class="open-bar" role="status" ref={ref}>
      <button class="btn btn-sm btn-primary open-bar-go" onClick={() => (location.href = appUrl())}>
        在 App 中打开
      </button>
      <button class="icon-btn open-bar-x" aria-label="关闭" onClick={close}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
}
