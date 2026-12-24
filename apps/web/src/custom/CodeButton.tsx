import { useState } from 'preact/hooks';
import { Presence } from '../components/Presence.tsx';
import { CodeDialog, CodeIcon, IconAction } from '../components/Study.tsx';

/** 「局面代码」按钮，点开和复盘推演同一个弹窗；不给 onOk 就只能看和复制 */
export function CodeButton({ code, hint, placeholder, onOk }: { code: string; hint?: string; placeholder?: string; onOk?: (text: string) => Promise<string | void> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconAction label="局面代码" title={onOk ? '查看、修改局面代码' : '查看、复制局面代码'} onClick={() => setOpen(true)} icon={<CodeIcon />} />
      <Presence show={open}>{() => <CodeDialog code={code} hint={hint} placeholder={placeholder} onClose={() => setOpen(false)} onOk={onOk} />}</Presence>
    </>
  );
}
