import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { funCode, parseFunCode } from '@renju/core';
import { CodeDialog } from '../../components/Study.tsx';
import { Presence } from '../../components/Presence.tsx';
import { goBack } from '../../nav.ts';
import { PageHead } from '../parts.tsx';
import { FunTry } from './FunTry.tsx';

/** 复盘推演的「趣味 VCF」：用带棋盘大小的局面代码导入，自己摆，不给看答案。lead 是选规则的一排按钮 */
export function FunStudy({ initial, lead }: { initial: string; lead: ComponentChildren }) {
  const [pos, setPos] = useState(() => parseFunCode(initial));
  const [open, setOpen] = useState(!pos);
  const code = pos ? funCode(pos) : '';
  return (
    <div class="page">
      <PageHead title="复盘推演" onBack={() => goBack('/practice')} />
      <div class="pz-body">
        <div class="pz-row pz-wrap">{lead}</div>
        {pos ? <FunTry key={code} pos={pos} noAnswer /> : null}
        <button type="button" class={`btn btn-block${pos ? '' : ' btn-accent'}`} onClick={() => setOpen(true)}>局面代码</button>
      </div>
      <Presence show={open}>
        {() => (
          <CodeDialog
            code={code}
            hint="开头是棋盘大小，比如 24x13;b:h8i9;w:j10。"
            placeholder="24x13;b:h8i9;w:j10"
            onClose={() => setOpen(false)}
            onOk={async (text) => {
              const next = parseFunCode(text);
              if (text && !next) return '代码不对：开头要有棋盘大小，比如 24x13;b:h8i9;w:j10';
              setPos(next);
            }}
          />
        )}
      </Presence>
    </div>
  );
}
