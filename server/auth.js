import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import AuthSession from './models/AuthSession.js';

const scrypt = promisify(scryptCallback);
const COOKIE_NAME = 'mausam_session';
const SESSION_DAYS = 7;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scrypt(password, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  const [salt, expectedHex] = String(storedHash || '').split(':');
  if (!salt || !expectedHex) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge
  };
}

export async function createSession(userId, res) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await AuthSession.create({ user: userId, tokenHash: digest(token), expiresAt });
  res.cookie(COOKIE_NAME, token, cookieOptions(SESSION_MS));
}

export async function destroySession(req, res) {
  const token = readCookie(req, COOKIE_NAME);
  if (token) await AuthSession.deleteOne({ tokenHash: digest(token) });
  res.clearCookie(COOKIE_NAME, cookieOptions(0));
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  const pair = header.split(';').map(value => value.trim()).find(value => value.startsWith(`${name}=`));
  if (!pair) return '';
  try { return decodeURIComponent(pair.slice(name.length + 1)); }
  catch { return ''; }
}

export async function requireAuth(req, res, next) {
  try {
    const token = readCookie(req, COOKIE_NAME);
    if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });
    const session = await AuthSession.findOne({ tokenHash: digest(token), expiresAt: { $gt: new Date() } }).populate('user');
    if (!session?.user) {
      res.clearCookie(COOKIE_NAME, cookieOptions(0));
      return res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    }
    req.user = session.user;
    res.set('Cache-Control', 'private, no-store');
    next();
  } catch (error) { next(error); }
}
