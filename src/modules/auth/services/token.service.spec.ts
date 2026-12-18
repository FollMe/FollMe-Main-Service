import { HttpException } from '@nestjs/common';
import { hashToken, REUSE_GRACE_MS, TokenService } from './token.service';

/** Small in-memory stand-in for the two Mongoose models TokenService uses. */
function setup(users: Record<string, any> = { u1: { _id: 'u1', name: 'Minh' } }) {
  const docs: any[] = [];
  const matches = (doc, q) => Object.entries(q).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && '$gt' in v) return doc[k] > v.$gt;
    if (v === null) return doc[k] == null;
    return String(doc[k]) === String(v);
  });
  const exec = (value) => ({ exec: async () => value });
  const refreshTokenModel: any = {
    docs,
    create: jest.fn(async (doc) => { docs.push({ revokedAt: null, ...doc }); return doc; }),
    findOne: jest.fn((q) => exec(docs.find((d) => matches(d, q)) ?? null)),
    findOneAndUpdate: jest.fn((q, u) => {
      const d = docs.find((x) => matches(x, q));
      if (d) Object.assign(d, u.$set);
      return exec(d ?? null);
    }),
    updateMany: jest.fn((q, u) => {
      docs.filter((d) => matches(d, q)).forEach((d) => Object.assign(d, u.$set));
      return exec(undefined);
    }),
  };
  const userModel: any = {
    findOne: jest.fn((q) => exec(users[String(q._id)] ?? null)),
  };
  const jwtService: any = { sign: jest.fn((p) => `jwt-for-${p.sub}`) };
  const svc = new TokenService(refreshTokenModel, userModel, jwtService);
  return { svc, docs, users };
}

describe('TokenService', () => {
  it('issues an access token and a refresh token, storing only its hash', async () => {
    const { svc, docs } = setup();
    const out = await svc.issue('u1');
    expect(out.token).toBe('jwt-for-u1');
    expect(out.refreshToken.length).toBeGreaterThan(30);
    expect(out.refreshExp).toBeGreaterThan(Date.now() / 1000 + 29 * 24 * 3600);
    expect(docs).toHaveLength(1);
    expect(docs[0].tokenHash).toBe(hashToken(out.refreshToken));
    expect(JSON.stringify(docs)).not.toContain(out.refreshToken);
  });

  it('rotates: the new token works and the old one stops working', async () => {
    const { svc } = setup();
    const first = await svc.issue('u1');
    const second = await svc.rotate(first.refreshToken);
    expect(second.token).toBe('jwt-for-u1');
    expect(second.user.name).toBe('Minh');
    expect(second.refreshToken).not.toBe(first.refreshToken);
    await expect(svc.rotate(first.refreshToken)).rejects.toBeInstanceOf(HttpException);
    await expect(svc.rotate(second.refreshToken)).resolves.toBeTruthy();
  });

  it('a stolen token used again after the grace period ends the whole login', async () => {
    const { svc, docs } = setup();
    const first = await svc.issue('u1');
    const second = await svc.rotate(first.refreshToken);
    // pretend the first rotation happened a while ago
    docs.find((d) => d.tokenHash === hashToken(first.refreshToken)).revokedAt = new Date(Date.now() - REUSE_GRACE_MS - 1000);
    await expect(svc.rotate(first.refreshToken)).rejects.toBeInstanceOf(HttpException);
    await expect(svc.rotate(second.refreshToken)).rejects.toBeInstanceOf(HttpException);
  });

  it('two tabs refreshing at once do not end the login', async () => {
    const { svc } = setup();
    const first = await svc.issue('u1');
    const winner = await svc.rotate(first.refreshToken);
    await expect(svc.rotate(first.refreshToken)).rejects.toBeInstanceOf(HttpException);
    await expect(svc.rotate(winner.refreshToken)).resolves.toBeTruthy();
  });

  it('refuses expired, unknown and empty tokens', async () => {
    const { svc, docs } = setup();
    const t = await svc.issue('u1');
    docs[0].expiresAt = new Date(Date.now() - 1);
    await expect(svc.rotate(t.refreshToken)).rejects.toBeInstanceOf(HttpException);
    await expect(svc.rotate('nope-nope-nope-nope')).rejects.toBeInstanceOf(HttpException);
    await expect(svc.rotate('')).rejects.toBeInstanceOf(HttpException);
  });

  it('a blocked user cannot refresh', async () => {
    const { svc, users } = setup();
    const t = await svc.issue('u1');
    users.u1.block = true;
    await expect(svc.rotate(t.refreshToken)).rejects.toThrow('Tài khoản của bạn đang bị khóa');
  });

  it('logout ends the login, other logins keep working', async () => {
    const { svc } = setup();
    const phone = await svc.issue('u1');
    const laptop = await svc.issue('u1');
    const phone2 = await svc.rotate(phone.refreshToken);
    await svc.revoke(phone2.refreshToken);
    await expect(svc.rotate(phone2.refreshToken)).rejects.toBeInstanceOf(HttpException);
    await expect(svc.rotate(laptop.refreshToken)).resolves.toBeTruthy();
    await expect(svc.revoke(undefined)).resolves.toBeUndefined();
  });
});
