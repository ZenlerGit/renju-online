/** 群弈五子棋 Hz 标志（墨框胡桃盘），和浏览器标签图标同一个文件 */
export function Logo({ size = 40 }: { size?: number }) {
  return <img src="/favicon.svg" width={size} height={size} alt="" aria-hidden="true" style={{ display: 'block', flex: 'none' }} />;
}
