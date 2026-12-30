import { expect, test, type Browser, type Page } from '@playwright/test';

// 手机竖屏（390×844）冒烟：只验证主流程能走通，不验证细节。
// 每个测试开新浏览器上下文，用完整模式（有残局、复盘），并预先关掉各种引导弹窗。

async function newPlayer(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript((n) => {
    localStorage.setItem('renju.nickname', n);
    localStorage.setItem('renju.named', '1');
    localStorage.setItem('renju.mode', 'full');
    for (const g of ['home', 'room', 'tap']) localStorage.setItem(`renju.guide.${g}.v1`, '1');
  }, name);
  const page = await ctx.newPage();
  // 游客账号密钥是首页静默注册的，进房前要先有，否则连接会被拒
  await page.goto('/');
  await page.waitForFunction(() => !!localStorage.getItem('renju.deviceKey'));
  return page;
}

async function skipWelcome(page: Page) {
  const skip = page.getByRole('button', { name: '跳过，直接开始' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

async function createRoom(page: Page): Promise<string> {
  await skipWelcome(page);
  await page.getByRole('button', { name: /创建房间/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^(确定|创建)/ }).last().click();
  await page.waitForURL(/\/r\/\d{6}/);
  return page.url();
}

/** 房主建房，第二个人先后进同一房间，两人都准备后自动开局 */
async function startGame(browser: Browser) {
  const a = await newPlayer(browser, '甲');
  const url = await createRoom(a);
  const b = await newPlayer(browser, '乙');
  await b.goto(url);
  for (const p of [a, b]) await p.getByRole('button', { name: '准备', exact: true }).click();
  const board = (p: Page) => p.getByRole('img', { name: /^棋盘，已下/ });
  await expect(board(a)).toBeVisible({ timeout: 15_000 });
  await expect(a.getByRole('button', { name: '悔棋、认输、求和' })).toBeVisible();
  return { a, b, board };
}

test('首页能打开，能看到创建和加入房间', async ({ browser }) => {
  const p = await newPlayer(browser, '甲');
  await skipWelcome(p);
  await expect(p.getByRole('button', { name: /创建房间/ })).toBeVisible();
  await expect(p.getByRole('button', { name: /加入房间/ })).toBeVisible();
});

test('建房后进入房间页，自己坐在座位上', async ({ browser }) => {
  const p = await newPlayer(browser, '甲');
  await createRoom(p);
  await expect(p.getByText(/房间号 \d{6}/)).toBeVisible();
  await expect(p.getByText('甲 坐到了')).toBeVisible();
  await expect(p.getByRole('button', { name: '准备', exact: true })).toBeVisible();
});

test('两人先后进同一房间，入座准备后自动开局', async ({ browser }) => {
  const { a } = await startGame(browser);
  await expect(a.getByRole('button', { name: '悔棋、认输、求和' })).toBeVisible();
});

test('开局后轮到的一方落子，双方棋盘都多一手', async ({ browser }) => {
  const { a, b, board } = await startGame(browser);
  const click = async (p: Page) => {
    const box = (await board(p).boundingBox())!;
    // 天元：15 路棋盘正中
    // 第一次点出预览，再点一次才落下
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  // 不知道谁先手，两边都点，只有轮到的那边有效
  await click(a);
  await click(b);
  await expect(board(a)).toHaveAccessibleName('棋盘，已下 1 手');
  await expect(board(b)).toHaveAccessibleName('棋盘，已下 1 手');
});

test('认输后弹出结束页，有再来一局和复盘', async ({ browser }) => {
  const { a } = await startGame(browser);
  await a.getByRole('button', { name: '悔棋、认输、求和' }).click();
  await a.getByRole('button', { name: '认输', exact: true }).click();
  await a.locator('.dialog').getByRole('button', { name: '认输' }).click();
  const end = a.locator('.ge');
  await expect(end).toBeVisible();
  await expect(end.getByRole('button', { name: '再来一局' })).toBeVisible();
  await expect(end.getByRole('button', { name: '复盘' })).toBeVisible();
});

test('复盘推演页能打开，有棋盘和局面代码入口', async ({ browser }) => {
  const p = await newPlayer(browser, '甲');
  await p.goto('/study');
  await expect(p.getByRole('img', { name: /^棋盘，已下 0 手/ })).toBeVisible();
  await expect(p.getByRole('button', { name: '局面代码' })).toBeVisible();
});

test('残局：进 VCF 练习的一道题，棋盘能点开', async ({ browser }) => {
  const p = await newPlayer(browser, '甲');
  await p.goto('/endgame');
  await p.getByText('VCF 练习').click();
  await p.getByText('初出茅庐').click();
  await p.getByRole('button', { name: '1', exact: true }).click();
  const board = p.getByRole('img', { name: /^棋盘，已下/ });
  await expect(board).toBeVisible();
  const box = (await board.boundingBox())!;
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(board).toBeVisible();
});
