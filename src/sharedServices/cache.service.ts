import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

/**
 * Short-lived keys (sign-up codes, cooldowns, a profile list cache) kept in
 * MongoDB, which the service already uses. This replaced a free Redis Cloud
 * database that was deleted whenever it sat unused for a while.
 *
 * Each key is one document: { _id: key, value, n, expiresAt }. A TTL index
 * removes expired documents (Mongo checks about once a minute), and every
 * read also ignores documents past expiresAt, so expiry is exact.
 */
export const CACHE_COLLECTION = 'cache_entries';

type Key = string;

interface Entry {
  _id: string;
  value?: any;
  n?: number;
  expiresAt: Date;
}

function isDuplicateKey(err: any) {
  return err?.code === 11000;
}

@Injectable()
export class CacheService implements OnModuleInit {
  constructor(@InjectConnection() private readonly connection: Connection) { }

  private get col() {
    return this.connection.collection<Entry>(CACHE_COLLECTION);
  }

  public async onModuleInit() {
    // Not awaited: a slow index build must not hold up startup.
    this.col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
      .catch(err => console.log('Cache index error: ', err?.message ?? err));
  }

  private expiry(seconds: number) {
    return new Date(Date.now() + seconds * 1000);
  }

  public async set(key: Key, value: number | string, duration: number): Promise<string> {
    await this.col.updateOne(
      { _id: String(key) },
      { $set: { value: String(value), expiresAt: this.expiry(duration) }, $unset: { n: '' } },
      { upsert: true },
    );
    return 'OK';
  }

  /** Sets the key only if it does not exist yet (or has expired); true if it was set. */
  public async setIfAbsent(key: Key, value: number | string, duration: number): Promise<boolean> {
    try {
      // Matches only a missing or expired key. A live key makes the upsert
      // insert a second document with the same _id, which Mongo refuses.
      await this.col.updateOne(
        { _id: String(key), expiresAt: { $lte: new Date() } },
        { $set: { value: String(value), expiresAt: this.expiry(duration) }, $unset: { n: '' } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      if (isDuplicateKey(err)) {
        return false;
      }
      throw err;
    }
  }

  /** Increments a counter that expires `duration` seconds after creation. */
  public async incr(key: Key, duration: number): Promise<number> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const live = await this.col.findOneAndUpdate(
        { _id: String(key), expiresAt: { $gt: new Date() } },
        { $inc: { n: 1 } },
        { returnDocument: 'after' },
      );
      if (live.value) {
        return live.value.n;
      }
      try {
        await this.col.updateOne(
          { _id: String(key), expiresAt: { $lte: new Date() } },
          { $set: { n: 1, expiresAt: this.expiry(duration) }, $unset: { value: '' } },
          { upsert: true },
        );
        return 1;
      } catch (err) {
        // Someone else started the counter at the same moment: increment theirs
        if (!isDuplicateKey(err)) {
          throw err;
        }
      }
    }
    throw new Error(`Cannot increment cache key ${key}`);
  }

  public async get(key: Key): Promise<string | null> {
    const entry = await this.col.findOne({ _id: String(key), expiresAt: { $gt: new Date() } });
    return entry?.value ?? null;
  }

  public async setJSON(key: string, value: any, duration: number): Promise<string> {
    try {
      await this.col.updateOne(
        { _id: key },
        { $set: { value, expiresAt: this.expiry(duration) }, $unset: { n: '' } },
        { upsert: true },
      );
      return 'OK';
    } catch (err) {
      // Only a cache: failing to fill it must not fail the request
      console.log('Cache write error: ', err?.message ?? err);
      return 'NotOK';
    }
  }

  public async getJSON(key: string) {
    try {
      return await this.get(key);
    } catch (err) {
      console.log('Cache read error: ', err?.message ?? err);
      return null;
    }
  }

  /** @param isRestrict when false, a failure is ignored (returns 0) */
  public async del(isRestrict: boolean, key: Key): Promise<number> {
    try {
      const res = await this.col.deleteOne({ _id: String(key) });
      return res.deletedCount ?? 0;
    } catch (err) {
      if (isRestrict) {
        throw err;
      }
      return 0;
    }
  }
}
