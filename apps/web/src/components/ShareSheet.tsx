import { useEffect, useState } from 'preact/hooks';
import { canSaveToAlbum, saveToAlbum } from '../appShare.ts';
import { useTip } from '../custom/Tip.tsx';
import { copyText, inAndroidApp, inWeChat } from './Invite.tsx';
import './room/gameEnd.css';

/**
 * 分享页：预览图下面一个「动图」勾选框（默认不勾，就是静态图），勾上才现算动图。
 * 保存和分享按的是当前选中的那一种。没给 png 的只有动图，没有勾选框。
 * 「分享图片」只发图，「复制链接」只给链接；浏览器发不了图片的没有「分享图片」。
 *
 * 微信里网页不能存图、不能调起转发，只能长按图片；长按只认真正的网址，所以先把图临时放到服务器（/api/games/share-image）。
 */
export interface ShareSheetProps {
  title: string;
  /** 保存、分享时的文件名（不带扩展名） */
  fileBase: string;
  /** 「复制链接」给的链接（也是静态图上二维码扫出来的） */
  url?: string;
  png?: () => Promise<string>;
  gif: () => Promise<Blob | null>;
  onClose: () => void;
}

interface Picture {
  blob: Blob;
  src: string;
}

const dataUrl = (b: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });

/** 微信里长按用的网址；放不上去就用图片内容本身（有的手机长按也能存） */
async function hosted(b: Blob): Promise<string> {
  try {
    const res = await fetch('/api/games/share-image', { method: 'POST', headers: { 'content-type': b.type }, body: b });
    if (res.ok) return ((await res.json()) as { url: string }).url;
  } catch {
    // 断网时走下面
  }
  return dataUrl(b);
}

/** 这个浏览器能不能把图片交给系统分享 */
function canShareImage(ext: string): boolean {
  try {
    return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [new File(['x'], `x.${ext}`, { type: `image/${ext}` })] });
  } catch {
    return false;
  }
}

export function ShareSheet(p: ShareSheetProps) {
  const wechat = inWeChat();
  const [animated, setAnimated] = useState(!p.png);
  /** 静态图、动图各算一次；null 是没做出来 */
  const [pics, setPics] = useState<{ png?: Picture | null; gif?: Picture | null }>({});
  const [tip, showTip] = useTip();
  const ext = animated ? 'gif' : 'png';
  const pic = pics[ext];

  useEffect(() => {
    if (pic !== undefined) return;
    let gone = false;
    const make = async (): Promise<Picture | null> => {
      const blob = animated ? await p.gif() : await (await fetch(await p.png!())).blob();
      return blob && { blob, src: wechat ? await hosted(blob) : await dataUrl(blob) };
    };
    void make()
      .catch(() => null)
      .then((made) => gone || setPics((x) => ({ ...x, [ext]: made })));
    return () => {
      gone = true;
    };
  }, [ext]);

  const save = async () => {
    if (!pic) return;
    if (canSaveToAlbum()) {
      const r = await saveToAlbum(pic.blob, p.fileBase);
      if (r === 'saved') showTip({ title: '已存到相册' });
      else if (r === 'denied') showTip({ title: '允许后再点一次保存', text: '存图片要先给 App 存储权限' });
      else showTip({ title: '换成分享试试', text: '这台手机没让 App 存图片' });
      return;
    }
    if (inAndroidApp()) return showTip({ title: '请更新 App', text: '这个版本还不能存图片' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(pic.blob);
    a.download = `${p.fileBase}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const copy = async () => {
    const ok = await copyText(`${p.title}\n${p.url}`);
    showTip(ok ? { title: '链接已复制', text: '去聊天里粘贴，发给朋友' } : { title: '没复制上', text: '再点一次试试' });
  };

  const share = async () => {
    if (!pic) return;
    try {
      await navigator.share({ files: [new File([pic.blob], `${p.fileBase}.${ext}`, { type: pic.blob.type })], title: p.title });
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return;
      if (inAndroidApp() && !canSaveToAlbum()) showTip({ title: '请更新 App', text: '这个版本还不能分享动图' });
      else showTip({ title: '先保存，再去微信发', text: '这台手机没能打开分享' });
    }
  };

  return (
    <>
      <div class="overlay ge-share" onClick={p.onClose}>
        <div class="ge-share-box" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`分享：${p.title}`}>
          <div class="ge-share-view">
            {pic ? <img class="selectable" src={pic.src} alt={p.title} /> : <span class="ge-tip">{pic === null ? '没做出来，关掉再试一次' : animated ? '正在生成动图…' : '正在画图…'}</span>}
          </div>
          {p.png ? (
            <label class="ss-gif">
              <input type="checkbox" checked={animated} onChange={(e) => setAnimated((e.target as HTMLInputElement).checked)} />
              动图
            </label>
          ) : null}
          {wechat && pic ? <b class="ss-press">长按图片，发给朋友或保存</b> : null}
          <div class="ge-btns">
            {wechat ? null : <button class="ge-sub" disabled={!pic} onClick={() => void save()}>保存</button>}
            {p.url ? <button class="ge-sub" onClick={() => void copy()}>复制链接</button> : null}
            {!wechat && canShareImage(ext) ? (
              <button class="ge-go" disabled={!pic} onClick={() => void share()}>{animated ? '分享动图' : '分享图片'}</button>
            ) : null}
          </div>
        </div>
      </div>
      {tip}
    </>
  );
}
