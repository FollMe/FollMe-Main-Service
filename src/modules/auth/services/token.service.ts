import { createHash, randomBytes, randomUUID } from 'crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model } from 'mongoose';
import { RefreshToken, RefreshTokenDocument } from '../schemas/refreshToken.schema';
import { User, UserDocument } from '../schemas/user.schema';

const DAY = 24 * 60 * 60 * 1000;
/** A session stays alive while it is used at least once in this window. */
export const REFRESH_TOKEN_TTL_MS = 30 * DAY;
/**
 * Two tabs may refresh with the same token at the same moment; the loser
 * gets a plain 401 (and picks up the winner's token) instead of being
 * treated as a thief.
 */
export const REUSE_GRACE_MS = 30 * 1000;

export interface IssuedTokens {
  token: string;
  refreshToken: string;
  /** Unix seconds when the refresh token, i.e. the session, ends. */
  refreshExp: number;
}

export function hashToken(raw: string) {
  return createHash('sha256').update(raw).digest('hex');
}

const SESSION_ENDED = 'Phiên đăng nhập đã hết, vui lòng đăng nhập lại!';

@Injectable()
export class TokenService {
  constructor(
    @InjectModel(RefreshToken.name)
    private refreshTokenModel: Model<RefreshTokenDocument>,
    @InjectModel(User.name)
    private userModel: Model<UserDocument>,
    private jwtService: JwtService,
  ) { }

  signAccessToken(userId: string) {
    return this.jwtService.sign({ iss: 'FollMe', sub: String(userId) });
  }

  private async storeRefreshToken(userId: string, family: string) {
    const refreshToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    await this.refreshTokenModel.create({
      tokenHash: hashToken(refreshToken),
      user: userId,
      family,
      expiresAt,
    });
    return { refreshToken, refreshExp: Math.floor(expiresAt.getTime() / 1000) };
  }

  /** A new session after a login. */
  async issue(userId: string): Promise<IssuedTokens> {
    const { refreshToken, refreshExp } = await this.storeRefreshToken(String(userId), randomUUID());
    return { token: this.signAccessToken(userId), refreshToken, refreshExp };
  }

  /**
   * Trades a refresh token for a new access token and a new refresh token.
   * The old refresh token stops working.
   */
  async rotate(rawToken: string): Promise<IssuedTokens & { user: UserDocument }> {
    if (typeof rawToken !== 'string' || !rawToken) {
      throw new HttpException(SESSION_ENDED, HttpStatus.UNAUTHORIZED);
    }
    const tokenHash = hashToken(rawToken);
    const now = new Date();
    // Atomic: of two requests with the same token, only one gets it.
    const current = await this.refreshTokenModel.findOneAndUpdate(
      { tokenHash, revokedAt: null, expiresAt: { $gt: now } },
      { $set: { revokedAt: now } },
    ).exec();

    if (!current) {
      const used: any = await this.refreshTokenModel.findOne({ tokenHash }).exec();
      if (used?.revokedAt && now.getTime() - new Date(used.revokedAt).getTime() > REUSE_GRACE_MS) {
        // An old token came back: someone kept a copy. End that login everywhere.
        await this.revokeFamily(used.family);
      }
      throw new HttpException(SESSION_ENDED, HttpStatus.UNAUTHORIZED);
    }

    const user: any = await this.userModel.findOne({ _id: current.user }).exec();
    if (!user || user.block) {
      await this.revokeFamily(current.family);
      throw new HttpException(user?.block ? 'Tài khoản của bạn đang bị khóa' : SESSION_ENDED, HttpStatus.UNAUTHORIZED);
    }

    const { refreshToken, refreshExp } = await this.storeRefreshToken(String(user._id), current.family);
    return { token: this.signAccessToken(user._id), refreshToken, refreshExp, user };
  }

  /** Logout: the refresh token and every token of its login stop working. */
  async revoke(rawToken: string) {
    if (typeof rawToken !== 'string' || !rawToken) {
      return;
    }
    const found = await this.refreshTokenModel.findOne({ tokenHash: hashToken(rawToken) }).exec();
    if (found) {
      await this.revokeFamily(found.family);
    }
  }

  async revokeFamily(family: string) {
    await this.refreshTokenModel.updateMany(
      { family, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    ).exec();
  }
}
