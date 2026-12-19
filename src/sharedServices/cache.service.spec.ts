import { CacheService } from './cache.service';

/**
 * In-memory stand-in for the Mongo collection, following Mongo's rules for
 * the filters and updates CacheService uses, including that an upsert whose
 * filter misses a document with the same _id fails with a duplicate key.
 */
function fakeCollection() {
  const docs = new Map<string, any>();
  const matches = (doc: any, filter: any) => Object.entries(filter).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && '$gt' in v) return doc[k] > v.$gt;
    if (v && typeof v === 'object' && '$lte' in v) return doc[k] <= v.$lte;
    return doc[k] === v;
  });
  const apply = (doc: any, update: any) => {
    Object.assign(doc, update.$set ?? {});
    for (const k of Object.keys(update.$unset ?? {})) delete doc[k];
    for (const [k, v] of Object.entries(update.$inc ?? {})) doc[k] = (doc[k] ?? 0) + (v as number);
    return doc;
  };
  const find = (filter: any) => {
    const doc = docs.get(filter._id);
    return doc && matches(doc, filter) ? doc : null;
  };
  return {
    docs,
    createIndex: jest.fn(async () => 'ok'),
    findOne: jest.fn(async (filter) => (find(filter) ? { ...find(filter) } : null)),
    findOneAndUpdate: jest.fn(async (filter, update) => {
      const doc = find(filter);
      return { value: doc ? { ...apply(doc, update) } : null };
    }),
    updateOne: jest.fn(async (filter, update, opts: any = {}) => {
      const doc = find(filter);
      if (doc) {
        apply(doc, update);
        return { matchedCount: 1 };
      }
      if (!opts.upsert) return { matchedCount: 0 };
      if (docs.has(filter._id)) {
        throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
      }
      docs.set(filter._id, apply({ _id: filter._id }, update));
      return { upsertedCount: 1 };
    }),
    deleteOne: jest.fn(async (filter) => ({ deletedCount: docs.delete(filter._id) ? 1 : 0 })),
  };
}

function setup() {
  const col = fakeCollection();
  const svc = new CacheService({ collection: () => col } as any);
  return { svc, col };
}

describe('CacheService (MongoDB)', () => {
  afterEach(() => jest.useRealTimers());

  it('stores values as strings and reads them back', async () => {
    const { svc } = setup();
    await svc.set('certifyCodes:a@b.com', 123456, 60);
    expect(await svc.get('certifyCodes:a@b.com')).toBe('123456');
    expect(await svc.get('missing')).toBeNull();
  });

  it('forgets a key once it expires, even before Mongo removes it', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-19T00:00:00Z'), doNotFake: ['performance'] });
    const { svc } = setup();
    await svc.set('k', 'v', 60);
    jest.setSystemTime(new Date('2026-12-19T00:01:01Z'));
    expect(await svc.get('k')).toBeNull();
  });

  it('setIfAbsent: only the first caller wins until the key expires', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-19T00:00:00Z'), doNotFake: ['performance'] });
    const { svc } = setup();
    expect(await svc.setIfAbsent('cooldown', 1, 60)).toBe(true);
    expect(await svc.setIfAbsent('cooldown', 1, 60)).toBe(false);
    jest.setSystemTime(new Date('2026-12-19T00:01:01Z'));
    expect(await svc.setIfAbsent('cooldown', 1, 60)).toBe(true);
  });

  it('incr counts up and starts over after expiry', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-19T00:00:00Z'), doNotFake: ['performance'] });
    const { svc } = setup();
    expect(await svc.incr('attempts', 60)).toBe(1);
    expect(await svc.incr('attempts', 60)).toBe(2);
    expect(await svc.incr('attempts', 60)).toBe(3);
    jest.setSystemTime(new Date('2026-12-19T00:02:00Z'));
    expect(await svc.incr('attempts', 60)).toBe(1);
  });

  it('del removes a key', async () => {
    const { svc } = setup();
    await svc.set('k', 'v', 60);
    expect(await svc.del(true, 'k')).toBe(1);
    expect(await svc.get('k')).toBeNull();
    expect(await svc.del(false, 'k')).toBe(0);
  });

  it('keeps JSON values as they are', async () => {
    const { svc } = setup();
    await svc.setJSON('profiles', [{ _id: 'u1', name: 'Minh' }], 60);
    expect(await svc.getJSON('profiles')).toEqual([{ _id: 'u1', name: 'Minh' }]);
  });

  it('a broken cache read for JSON does not fail the request', async () => {
    const { svc, col } = setup();
    col.findOne.mockRejectedValueOnce(new Error('down'));
    expect(await svc.getJSON('profiles')).toBeNull();
  });
});
