import { useEffect, useState } from 'preact/hooks';

/**
 * 整盘动图的预览：显示生成好的 GIF，可以长按（微信里长按转发、保存），
 * 也可以点按钮调系统分享或下载。
 */
export function GameGifDialog({ blob, title, onClose }: { blob: Blob; title: string; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [fileName] = useState(() => `${title.replace(/[\\/:*?"<>|\s]+/g, '_') || 'game'}.gif`);

  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  const file = () => new File([blob], fileName, { type: 'image/gif' });

  const share = async () => {
    const f = file();
    if (typeof navigator.share !== 'function' || !navigator.canShare?.({ files: [f] })) return download();
    try {
      await navigator.share({ files: [f], title });
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') download();
    }
  };

  const download = () => {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="整盘动图" onClick={(e) => e.stopPropagation()}>
        <div class="row-between">
          <strong>整盘动图</strong>
          <button type="button" class="btn btn-sm" aria-label="关闭" onClick={onClose}>✕</button>
        </div>
        {url ? <img class="selectable" src={url} alt="整盘动图" style={{ width: '100%', borderRadius: '8px', display: 'block' }} /> : null}
        <div class="tiny muted">长按图片可以转发或保存。</div>
        <div class="row">
          <button type="button" class="btn btn-primary grow" onClick={() => void share()}>分享</button>
          <button type="button" class="btn grow" onClick={download}>下载</button>
        </div>
      </div>
    </div>
  );
}
