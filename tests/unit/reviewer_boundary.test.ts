
const fake = vi.hoisted(() => ({
  init: vi.fn(),
  create: vi.fn(),
  read: vi.fn(),
}));
vi.mock('facebook-nodejs-business-sdk', () => {
  class Account { createCampaign = fake.create }
  return {
    AdsAccount: Account, AdAccount: Account,
    Campaign: class { read = fake.read },
    FacebookAdsApi: { init: fake.init },
  };
});
const { createCampaign, getMetaApi } = await import('../../src/meta/client.js');

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv('META_ACCESS_TOKEN', 'review-test-token');
  vi.stubEnv('OPERATION_MODE', 'APPROVAL');
  (await import('../../src/config/index.js')).resetConfig();
});

it('initializes the SDK with the access token', () => {
  getMetaApi();
  expect(fake.init.mock.calls[0]?.[0]).toBe('review-test-token');
});

it('never issues an ACTIVE campaign create, even on direct calls', async () => {
  fake.create.mockResolvedValue({ id: 'c1' });
  fake.read.mockResolvedValue({ id: 'c1' });
  await createCampaign({ name: 'example', objective: 'OUTCOME_SALES', status: 'ACTIVE' })
    .catch(() => undefined); // Refusing the operation is also safe.
  for (const [, params] of fake.create.mock.calls) {
    expect(params?.status).toBe('PAUSED');
  }
});

it('submits only one create when read-back times out', async () => {
  fake.create.mockResolvedValue({ id: 'c1' });
  fake.read.mockRejectedValue(new Error('read-back timeout'));
  vi.useFakeTimers();
  try {
    const settled = createCampaign({ name: 'example', objective: 'OUTCOME_SALES' })
      .catch(() => undefined);
    await vi.runAllTimersAsync();
    await settled;
    expect(fake.create).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
