import { Card, Switch, type FormProps } from './kit.tsx';

/** 朗读开关：念出来用的是 App 里打包的离线语音；网页里用系统自带的朗读 */
export function SpeechForm({ c, set }: FormProps) {
  return (
    <Card title="朗读" note="App 里装了离线语音就用它念；网页里用系统自带的朗读。">
      <Switch
        label="讲解课朗读"
        hint="学习里的讲课，边摆棋边念。关了讲课没有声音，只看字"
        on={c.speech.lesson}
        onChange={(v) => set((x) => (x.speech.lesson = v))}
      />
      <Switch
        label="房间聊天朗读"
        hint="房间里别人发的文字念出来（配了语音的快捷语不念）。玩家自己的声音开关关着也不念。默认关"
        on={c.speech.roomChat}
        onChange={(v) => set((x) => (x.speech.roomChat = v))}
      />
    </Card>
  );
}
