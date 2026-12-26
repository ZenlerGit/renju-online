export interface AccountProfile {
  userId: string;
  nickname: string;
  avatar: string;
}

export interface RegisterResult extends AccountProfile {
  key: string;
}

export interface AccountProvider {
  register(requestedUserId?: string): RegisterResult;
  verify(userId: string, key: string): boolean;
  /** 这个 userId 注册过没有，注册过的必须带钥匙 */
  hasDeviceKey(userId: string): boolean;
  updateProfile(userId: string, nickname?: string, avatar?: string): AccountProfile | null;
}
