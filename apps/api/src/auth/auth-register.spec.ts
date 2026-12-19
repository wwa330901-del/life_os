import { BadRequestException, ConflictException } from '@nestjs/common';
import { AuthService } from './auth.service';

function setup(opts: { existing?: Record<string, unknown> | null; sendFails?: boolean } = {}) {
  const users = {
    findByEmail: jest.fn().mockResolvedValue(opts.existing ?? null),
    findByUsername: jest.fn().mockResolvedValue(null),
    createWithPassword: jest.fn((d: Record<string, unknown>) => Promise.resolve({ id: 'u1', ...d })),
    resetUnverified: jest.fn().mockResolvedValue({}),
  };
  const spaces = { createPersonalSpace: jest.fn().mockResolvedValue({}) };
  const email = {
    sendVerificationCode: opts.sendFails
      ? jest.fn().mockRejectedValue(new Error('Failed to send verification email'))
      : jest.fn().mockResolvedValue(undefined),
  };
  const service = new AuthService(users as never, spaces as never, {} as never, email as never, {} as never);
  return { service, users, spaces, email };
}

const dto = { username: 'tester', email: 'a@b.com', password: 'password1', name: '小明' };

describe('註冊', () => {
  it('寄信成功才建帳號', async () => {
    const { service, users, spaces, email } = setup();
    await service.register(dto as never);
    expect(email.sendVerificationCode).toHaveBeenCalled();
    expect(users.createWithPassword).toHaveBeenCalled();
    expect(spaces.createPersonalSpace).toHaveBeenCalled();
  });

  it('驗證信寄不出去：不留下帳號，回中文說明', async () => {
    const { service, users, spaces } = setup({ sendFails: true });
    await expect(service.register(dto as never)).rejects.toThrow(BadRequestException);
    await expect(service.register(dto as never)).rejects.toThrow(/Google 登入/);
    expect(users.createWithPassword).not.toHaveBeenCalled();
    expect(spaces.createPersonalSpace).not.toHaveBeenCalled();
  });

  it('還沒驗證的 Email 可以重新註冊（蓋掉舊資料、重寄）', async () => {
    const { service, users } = setup({ existing: { id: 'old', email: 'a@b.com', passwordHash: 'x', emailVerifiedAt: null } });
    await service.register(dto as never);
    expect(users.resetUnverified).toHaveBeenCalledWith('old', expect.objectContaining({ username: 'tester' }));
    expect(users.createWithPassword).not.toHaveBeenCalled();
  });

  it('已驗證的 Email 不能再註冊', async () => {
    const { service } = setup({ existing: { id: 'old', email: 'a@b.com', passwordHash: 'x', emailVerifiedAt: new Date() } });
    await expect(service.register(dto as never)).rejects.toThrow(ConflictException);
  });
});
