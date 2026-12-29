import { useEffect, useRef, useState } from 'preact/hooks';
import { copyText, inWeChat } from './Invite.tsx';
import './room/gameEnd.css';

/**
 * 分享页：只有一个分享入口。预览图右下角悬浮一个「动图」勾选框（默认不勾，就是静态图），
 * 勾上才现算动图（要等一会儿）。保存和分享按的是当前选中的那一种。
 */
export interface ShareSheetProps {
  title: string;
  /** 保存、分享时的文件名（不带扩展名） */
  fileBase: string;
  /** 分享时附带的链接（也是图上二维码扫出来的链接） */
  url: string;
  png: () => Promise<string>;
  gif: () => Promise<Blob | null>;
  onClose: () => void;
  flash: (text: string) => void;
}

const dataUrlBlob = async (u: string): Promise<Blob> => (await fetch(u)).blob();

export function ShareSheet(p: ShareSheetProps) {
  const wechat = inWeChat();
  const [animated, setAnimated] = useState(false);
  const [png, setPng] = useState<string | null>(null);
  const [gif, setGif] = useState<Blob | null>(null);
  const [gifUrl, setGifUrl] = useState<string | null>(null);
  const [gifBusy, setGifBusy] = useState(false);
  const [tip, setTip] = useState(wechat ? '长按图片，选「保存图片」或「发送给朋友」' : '');
  const gifAsked = useRef(false);

  useEffect(() => {
    void p.png().then(setPng);
  }, []);

  useEffect(() => {
    if (!animated || gifAsked.current) return;
    gifAsked.current = true;
    setGifBusy(true);
    void p
      .gif()
      .then((b) => {
        setGif(b);
        if (b) setGifUrl(URL.createObjectURL(b));
      })
      .finally(() => setGifBusy(false));
  }, [animated]);

  useEffect(
    () => () => {
      if (gifUrl) URL.revokeObjectURL(gifUrl);
    },
    [gifUrl],
  );

  const shown = animated ? gifUrl : png;
  const ext = animated ? 'gif' : 'png';
  const fileName = () => `${p.fileBase}.${ext}`;
  const blob = async (): Promise<Blob | null> => (animated ? gif : png ? dataUrlBlob(png) : null);

  const save = async () => {
    if (wechat) return setTip('微信里请长按上面的图片保存');
    const b = await blob();
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = fileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const share = async () => {
    const b = await blob();
    if (!b) return;
    const f = new File([b], fileName(), { type: animated ? 'image/gif' : 'image/png' });
    if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [f] })) {
      try {
        await navigator.share({ files: [f], title: p.title, text: `${p.title}\n${p.url}` });
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: p.title, text: p.title, url: p.url });
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(`${p.title}\n${p.url}`);
    p.flash(ok ? '链接已复制，去粘贴给朋友吧' : '复制失败，请长按地址栏复制链接');
  };

  return (
    <div class="overlay ge-share" onClick={p.onClose}>
      <div class="ge-share-box" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`分享：${p.title}`}>
        <div class="ge-share-view">
          {shown ? <img class="selectable" src={shown} alt={p.title} /> : <span class="small muted">{animated && gifBusy ? '正在生成动图，请稍等…' : '正在画图…'}</span>}
          <label class="ss-float">
            <input type="checkbox" checked={animated} onChange={(e) => setAnimated((e.target as HTMLInputElement).checked)} />
            动图
          </label>
        </div>
        {animated && !gifBusy && !gif ? <span class="small muted">这盘还没有子，没法做动图。</span> : null}
        {tip ? <span class="ge-tip">{tip}</span> : null}
        <div class="ge-btns">
          <button class="ge-sub" disabled={!shown} onClick={() => void save()}>
            保存到手机
          </button>
          <button class="ge-go" disabled={!shown || (animated && gifBusy)} onClick={() => void share()}>
            分享给好友
          </button>
        </div>
      </div>
    </div>
  );
}
