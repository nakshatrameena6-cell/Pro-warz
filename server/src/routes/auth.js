import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { COOKIE_NAME, cookieOptions, requireAuth, signToken } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const credentialsSchema = z.object({
  email: z
    .string({ required_error: 'Email is required' })
    .trim()
    .toLowerCase()
    .email('Enter a valid email address')
    .max(255, 'Email is too long'),
  password: z
    .string({ required_error: 'Password is required' })
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password is too long'),
});

export function createAuthRouter({ db, config }) {
  const router = Router();
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.nodeEnv === 'test',
    message: { error: 'Too many attempts, please try again later' },
  });

  router.post('/register', authLimiter, async (req, res, next) => {
    try {
      const { email, password } = credentialsSchema.parse(req.body);
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        throw new HttpError(409, 'Email is already registered');
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const result = db
        .prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)')
        .run(email, passwordHash);

      const user = db
        .prepare('SELECT id, email, created_at FROM users WHERE id = ?')
        .get(result.lastInsertRowid);

      const token = signToken(user.id, config.jwtSecret);
      res.cookie(COOKIE_NAME, token, cookieOptions(config.isProd));
      return res.status(201).json({ user });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/login', authLimiter, async (req, res, next) => {
    try {
      const { email, password } = credentialsSchema.parse(req.body);
      const user = db
        .prepare('SELECT id, email, password_hash, created_at FROM users WHERE email = ?')
        .get(email);

      if (!user) {
        throw new HttpError(401, 'Invalid email or password');
      }

      const matches = await bcrypt.compare(password, user.password_hash);
      if (!matches) {
        throw new HttpError(401, 'Invalid email or password');
      }

      const token = signToken(user.id, config.jwtSecret);
      res.cookie(COOKIE_NAME, token, cookieOptions(config.isProd));
      return res.status(200).json({
        user: {
          id: user.id,
          email: user.email,
          created_at: user.created_at,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(COOKIE_NAME, { path: '/' });
    return res.status(200).json({ ok: true });
  });

  router.get('/me', requireAuth(config.jwtSecret), (req, res, next) => {
    try {
      const user = db
        .prepare('SELECT id, email, created_at FROM users WHERE id = ?')
        .get(req.userId);
      if (!user) {
        throw new HttpError(401, 'User account not found');
      }
      return res.status(200).json({ user });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
