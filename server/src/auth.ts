import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { ApiError } from './domain';

const HASH_BYTES = 64;

export function normalizeCredentials(input: unknown): { username: string; password: string; nickname: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'INVALID_CREDENTIALS', 'request body must be an object');
  const body = input as Record<string, unknown>; const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : ''; const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : username;
  if (!/^[a-z0-9_.-]{3,24}$/.test(username)) throw new ApiError(400, 'INVALID_USERNAME', 'username must be 3-24 letters, numbers, dots, underscores, or hyphens');
  if (password.length < 8 || password.length > 128) throw new ApiError(400, 'INVALID_PASSWORD', 'password must be 8-128 characters');
  if (nickname.length < 1 || nickname.length > 24) throw new ApiError(400, 'INVALID_NICKNAME', 'nickname must be 1-24 characters');
  return { username, password, nickname };
}

export function normalizeLogin(input: unknown): { username: string; password: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'INVALID_CREDENTIALS', 'request body must be an object');
  const body = input as Record<string, unknown>; const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''; const password = typeof body.password === 'string' ? body.password : '';
  if (!username || password.length > 128) throw new ApiError(400, 'INVALID_CREDENTIALS', 'username and password are required');
  return { username, password };
}

export function hashPassword(password: string): string { const salt = randomBytes(16); return 'scrypt$' + salt.toString('hex') + '$' + scryptSync(password, salt, HASH_BYTES).toString('hex'); }
export function verifyPassword(password: string, encoded: string): boolean {
  const [algorithm, saltHex, hashHex] = encoded.split('$'); if (algorithm !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex'); if (expected.length !== HASH_BYTES) return false;
  return timingSafeEqual(scryptSync(password, Buffer.from(saltHex, 'hex'), HASH_BYTES), expected);
}
