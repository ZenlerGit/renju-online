import qrcode from 'qrcode-generator';

/** 二维码的格子：true 是黑格。画图（画布、SVG）都用它，保证长得一样 */
export function qrModules(url: string): { n: number; dark: (r: number, c: number) => boolean } {
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  return { n: q.getModuleCount(), dark: (r, c) => q.isDark(r, c) };
}
