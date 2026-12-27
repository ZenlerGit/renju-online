import { useEffect, useRef, useState } from 'preact/hooks';
import { copyText, inWeChat } from './Invite.tsx';
import './room/gameEnd.css';

/**
 * 分享页：上面选「图片」或「动图」，下面是生成好的图，底下是保存和分享。
 * 对局结束、历史对局、复盘推演都用它。动图要现算一会儿，第一次切到动图时才生成。
 */
export interface ShareSheetProps {
  title: string;
  /** 保存、分享时的文件名（不带扩展名） */
  fileBase: string;
  /** 分享时附带的链接（也是图上二维码扫出来的链接） */
  url: string;
  png: () => Promise<string>;
  gif: () => Promise<Blob | null>;
  initial: 'png' | 'gif';
  onClose: () => void;
  flash: (text: string) => void;
}

type Kind = 'png' | 'gif';

const dataUrlBlob = async (u: string): Promise<Blob> => (await fetch(u)).blob();

export function ShareSheet(p: ShareSheetProps) {
  const wechat = inWeChat();
  const [kind, setKind] = useState<Kind>(p.initial);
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
    if (kind !== 'gif' || gifAsked.current) return;
    gifAsked.current = true;
    setGifBusy(true);
    void p
      .gif()
      .then((b) => {
        setGif(b);
        if (b) setGifUrl(URL.createObjectURL(b));
      })
      .finally(() => setGifBusy(false));
  }, [kind]);

  useEffect(() => () => {
    if (gifUrl) URL.revokeObjectURL(gifUrl);
  }, [gifUrl]);

  const current = kind === 'png' ? png : gifUrl;
  const fileName = () => `${p.fileBase}.${kind === 'png' ? 'png' : 'gif'}`;

  const blob = async (): Promise<Blob | null> => (kind === 'png' ? (png ? dataUrlBlob(png) : null) : gif);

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
    const f = new File([b], fileName(), { type: kind === 'png' ? 'image/png' : 'image/gif' });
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
        <div class="row" role="tablist">
          <button type="button" role="tab" aria-selected={kind === 'png'} class={`btn btn-sm${kind === 'png' ? ' btn-primary' : ''}`} onClick={() => setKind('png')}>
            图片
          </button>
          <button type="button" role="tab" aria-selected={kind === 'gif'} class={`btn btn-sm${kind === 'gif' ? ' btn-primary' : ''}`} onClick={() => setKind('gif')}>
            动图
          </button>
        </div>
        <div class="ge-share-view">
          {current ? <img src={current} alt={p.title} /> : <span class="small muted">{kind === 'gif' && gifBusy ? '正在生成动图，请稍等…' : '正在画图…'}</span>}
          {kind === 'gif' && !gifBusy && !gif ? <span class="small muted">这盘还没有子，没法做动图。</span> : null}
        </div>
        {tip ? <span class="ge-tip">{tip}</span> : null}
        <div class="ge-btns">
          <button class="ge-sub" disabled={!current} onClick={() => void save()}>
            保存到手机
          </button>
          <button class="ge-go" disabled={!current} onClick={() => void share()}>
            分享给好友
          </button>
        </div>
      </div>
    </div>
  );
}
