import jwt from 'jsonwebtoken';

export const COOKIE_NAME = 'token';

export function signToken(userId, secret) {
  return jwt.sign({ sub: userId }, secret, { expiresIn: '7d' });
}

export function verifyToken(token, secret) {
  const payload = jwt.verify(token, secret);
  const userId = Number(payload.sub);
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error('Invalid token subject');
  }
  return userId;
}

export function cookieOptions(isProd) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  };
}

export function requireAuth(secret) {
  return (req, res, next) => {
    const token = req.cookies?.[COOKIE_NAME];
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    try {
      req.userId = verifyToken(token, secret);
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }
  };
}
