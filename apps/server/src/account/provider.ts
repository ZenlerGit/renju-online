export interface AccountProfile {
  userId: string;
  nickname: string;
  avatar: string;
}

export interface RegisterResult extends AccountProfile {
  key: string;
}

export interface AccountProvider {
  methods(): string[];
  register(requestedUserId?: string): RegisterResult;
  verify(userId: string, key: string): boolean;
  /** 这个 userId 是否已经注册并绑定了设备钥匙 */
  hasDeviceKey(userId: string): boolean;
  updateProfile(userId: string, nickname?: string, avatar?: string): AccountProfile | null;
}
