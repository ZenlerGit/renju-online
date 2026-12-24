import { useState } from 'preact/hooks';
import { copyText } from '../../components/Invite.tsx';

/** 复制局面代码；浏览器不让复制时弹出代码让玩家自己选 */
export function CopyCode({ code }: { code: string }) {
  const [done, setDone] = useState('');
  const copy = async () => {
    if (await copyText(code)) setDone(code);
    else prompt('复制局面代码', code);
  };
  return <button type="button" class="btn" onClick={() => void copy()}>{done === code ? '✓ 已复制' : '复制局面代码'}</button>;
}
