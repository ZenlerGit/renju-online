export interface AccountProfile {
  userId: string;
  /** 还没起过名字是空字符串 */
  nickname: string;
  avatar: string;
}

export interface RegisterResult extends AccountProfile {
  key: string;
}

export interface AccountProvider {
  /** 编号没人用过就沿用；已经用这把钥匙注册过就还是它；否则发新编号 */
  register(requestedUserId?: string, newKey?: string): RegisterResult;
  verify(userId: string, key: string): boolean;
  /** 这个 userId 注册过没有，注册过的必须带钥匙 */
  hasDeviceKey(userId: string): boolean;
  updateProfile(userId: string, nickname?: string, avatar?: string): AccountProfile | null;
}
