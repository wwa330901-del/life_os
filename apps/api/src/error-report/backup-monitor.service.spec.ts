import { BackupMonitorService } from './backup-monitor.service';

const now = new Date('2026-11-10T01:00:00Z');

function run(response: unknown) {
  global.fetch = jest.fn().mockResolvedValue(response) as never;
  const service = new BackupMonitorService();
  const error = jest.spyOn(service['logger'], 'error').mockImplementation();
  jest.spyOn(service['logger'], 'warn').mockImplementation();
  return { service, error };
}
const ok = (runs: { created_at: string; conclusion?: string | null }[]) => ({
  ok: true,
  json: () => Promise.resolve({ workflow_runs: runs.map((r) => ({ conclusion: 'success', ...r })) }),
});

describe('BackupMonitorService', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('最近有成功：不吵', async () => {
    const { service, error } = run(ok([{ created_at: '2026-11-09T18:30:00Z' }]));
    await service.check(now);
    expect(error).not.toHaveBeenCalled();
  });

  it('超過 36 小時沒成功：通知', async () => {
    const { service, error } = run(ok([{ created_at: '2026-11-08T00:00:00Z' }]));
    await service.check(now);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('最新一次失敗、前一次成功且夠近：不吵', async () => {
    const { service, error } = run(
      ok([
        { created_at: '2026-11-09T20:00:00Z', conclusion: 'failure' },
        { created_at: '2026-11-09T18:30:00Z' },
      ]),
    );
    await service.check(now);
    expect(error).not.toHaveBeenCalled();
  });

  it('最近幾次都失敗或還在跑：用最後一次成功的時間判斷', async () => {
    const { service, error } = run(
      ok([
        { created_at: '2026-11-09T20:00:00Z', conclusion: null },
        { created_at: '2026-11-09T00:00:00Z', conclusion: 'failure' },
        { created_at: '2026-11-08T00:00:00Z' },
      ]),
    );
    await service.check(now);
    expect(error.mock.calls[0][0]).toContain('2026-11-08T00:00:00Z');
  });

  it('從來沒成功過：通知', async () => {
    const { service, error } = run(ok([]));
    await service.check(now);
    expect(error.mock.calls[0][0]).toContain('還沒有成功過');
  });

  it('GitHub 自己查不到：不誤報', async () => {
    const { service, error } = run({ ok: false, status: 503 });
    await service.check(now);
    expect(error).not.toHaveBeenCalled();
  });
});
