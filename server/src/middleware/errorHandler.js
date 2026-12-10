import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof ZodError) {
    const fields = {};
    for (const issue of err.issues) {
      const key = issue.path[0] ? String(issue.path[0]) : 'form';
      if (!fields[key]) {
        fields[key] = issue.message;
      }
    }
    const firstMessage = err.issues[0]?.message || 'Validation failed';
    return res.status(400).json({ error: firstMessage, fields });
  }

  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message });
  }

  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body' });
  }

  return res.status(500).json({ error: 'Internal server error' });
}
