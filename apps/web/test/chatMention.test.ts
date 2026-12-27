import { describe, expect, it } from 'vitest';
import { splitMentions } from '../src/components/Chat.tsx';

describe('聊天里的 @', () => {
  it('切出被 @ 的昵称，长的昵称先认', () => {
    expect(splitMentions('来 @小明明 下一盘', ['小明', '小明明'])).toEqual(['来 ', '小明明', ' 下一盘']);
    expect(splitMentions('@小明 你先', ['小明', '小明明'])).toEqual(['', '小明', ' 你先']);
  });

  it('不在名单里的、名单是空的都当普通文字；昵称里的符号照字面认', () => {
    expect(splitMentions('@路人 你好', ['小明'])).toEqual(['@路人 你好']);
    expect(splitMentions('@小明', [])).toEqual(['@小明']);
    expect(splitMentions('@a.b(1) hi @axb(1)', ['a.b(1)'])).toEqual(['', 'a.b(1)', ' hi @axb(1)']);
  });
});
