import { Document, Schema, Types } from 'mongoose';

/**
 * One refresh token. Only its SHA-256 is stored, so a leaked database does
 * not hand out sessions. Tokens of one login share a `family`: each refresh
 * revokes the used token and issues the next one in the same family, and a
 * revoked token used again revokes the whole family (it was stolen).
 */
export class RefreshToken {
  tokenHash: string;
  user: Types.ObjectId | string;
  family: string;
  expiresAt: Date;
  revokedAt?: Date | null;
}

export const RefreshTokenSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  family: { type: String, required: true, index: true },
  // Mongo removes the document once it expires
  expiresAt: { type: Date, required: true, expires: 0 },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

export type RefreshTokenDocument = RefreshToken & Document;
