import nodemailer from 'nodemailer';

export type SendMail = (to: string, subject: string, text: string) => Promise<void>;

/**
 * 发邮件用的邮箱，从环境变量读：MAIL_HOST（如 smtp.qq.com）、MAIL_PORT（默认 465）、MAIL_USER（邮箱地址）、MAIL_PASS（授权码）。
 * 没配 MAIL_HOST 返回 null，网页上就不出现登录。
 */
export function mailFromEnv(env: NodeJS.ProcessEnv = process.env): SendMail | null {
  const host = env.MAIL_HOST;
  const user = env.MAIL_USER;
  if (!host || !user) return null;
  const port = Number(env.MAIL_PORT ?? 465);
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    ...(env.MAIL_PASS ? { auth: { user, pass: env.MAIL_PASS } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return async (to, subject, text) => {
    await transport.sendMail({ from: { name: '群弈五子棋', address: user }, to, subject, text });
  };
}
