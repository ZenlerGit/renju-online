/** 列 J 读「勾」（扑克牌的念法），和 G 分开 */
const spoken = (text: string) => text.replace(/\b([A-O])(\d+)\b/g, (_, col: string, row: string) => `${col === 'J' ? '勾' : col}${row}`);

/** 用系统自带的中文语音念一句，念完或者被打断时返回。没有语音就按字数等 */
export function speak(text: string): Promise<void> {
  const voice = speechSynthesis.getVoices().find((v) => v.lang === 'zh-CN');
  const guess = 600 + text.length * 260;
  if (!voice) return new Promise((done) => setTimeout(done, guess));
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(spoken(text));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.5;
    // 个别系统念完不发事件，最多等预计时长的两倍
    const timer = setTimeout(done, guess * 2);
    u.onend = u.onerror = () => {
      clearTimeout(timer);
      done();
    };
    speechSynthesis.speak(u);
  });
}

export function hush(): void {
  speechSynthesis.cancel();
}
