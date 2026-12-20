/**
 * 账号用哪一套：
 * 'guest'：游客账号（设备钥匙），不绑定、不设密码。
 * 'bound'：在游客账号上加绑定邮箱、邮箱验证码登录、可选密码（任务 10，暂未实现）。
 */
export const ACCOUNT_MODE: 'guest' | 'bound' = 'guest';
