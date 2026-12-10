import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const statusValues = ['todo', 'in_progress', 'done'];
const priorityValues = ['low', 'medium', 'high'];

const dueDateSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined || val === null) return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine(
    (val) => {
      if (val === null) return true;
      return /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(val) && !Number.isNaN(Date.parse(val));
    },
    { message: 'Due date must be a valid ISO date (YYYY-MM-DD)' }
  );

const createTaskSchema = z.object({
  title: z
    .string({ required_error: 'Title is required' })
    .trim()
    .min(1, 'Title is required')
    .max(120, 'Title must be at most 120 characters'),
  description: z
    .string()
    .max(2000, 'Description must be at most 2000 characters')
    .optional()
    .default(''),
  status: z.enum(statusValues).optional().default('todo'),
  priority: z.enum(priorityValues).optional().default('medium'),
  due_date: dueDateSchema,
});

const updateTaskSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Title cannot be empty')
      .max(120, 'Title must be at most 120 characters')
      .optional(),
    description: z
      .string()
      .max(2000, 'Description must be at most 2000 characters')
      .optional(),
    status: z.enum(statusValues).optional(),
    priority: z.enum(priorityValues).optional(),
    due_date: dueDateSchema,
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'At least one field must be provided to update',
  });

const listQuerySchema = z.object({
  status: z.enum(statusValues).optional(),
  priority: z.enum(priorityValues).optional(),
  q: z.string().trim().max(120).optional(),
  sort: z.enum(['due_date', 'created_at', 'priority']).optional().default('created_at'),
  order: z.enum(['asc', 'desc']).optional().default('desc'),
});

function parseTaskId(rawId) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new HttpError(400, 'Invalid task id');
  }
  return id;
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function buildOrderClause(sort, order) {
  const dir = order === 'asc' ? 'ASC' : 'DESC';
  if (sort === 'due_date') {
    // Keep tasks without a due date at the bottom regardless of sort direction.
    return `due_date IS NULL ASC, due_date ${dir}, id DESC`;
  }
  if (sort === 'priority') {
    return `CASE priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END ${dir}, id DESC`;
  }
  return `created_at ${dir}, id ${dir}`;
}

export function createTasksRouter({ db, config, io }) {
  const router = Router();
  router.use(requireAuth(config.jwtSecret));

  const emitToUser = (userId, event, payload) => {
    if (io) {
      io.to(`user:${userId}`).emit(event, payload);
    }
  };

  router.post('/', (req, res, next) => {
    try {
      const data = createTaskSchema.parse(req.body);
      const result = db
        .prepare(
          `INSERT INTO tasks (user_id, title, description, status, priority, due_date)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(req.userId, data.title, data.description, data.status, data.priority, data.due_date);

      const task = db
        .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
        .get(result.lastInsertRowid, req.userId);

      emitToUser(req.userId, 'task:created', task);
      return res.status(201).json({ task });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/', (req, res, next) => {
    try {
      const query = listQuerySchema.parse(req.query);
      const conditions = ['user_id = ?'];
      const params = [req.userId];

      if (query.status) {
        conditions.push('status = ?');
        params.push(query.status);
      }
      if (query.priority) {
        conditions.push('priority = ?');
        params.push(query.priority);
      }
      if (query.q) {
        conditions.push("title LIKE ? ESCAPE '\\'");
        params.push(`%${escapeLike(query.q)}%`);
      }

      const orderBy = buildOrderClause(query.sort, query.order);
      const sql = `SELECT * FROM tasks WHERE ${conditions.join(' AND ')} ORDER BY ${orderBy}`;
      const tasks = db.prepare(sql).all(...params);
      return res.status(200).json({ tasks });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/:id', (req, res, next) => {
    try {
      const id = parseTaskId(req.params.id);
      const task = db
        .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
        .get(id, req.userId);
      if (!task) {
        throw new HttpError(404, 'Task not found');
      }
      return res.status(200).json({ task });
    } catch (err) {
      return next(err);
    }
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const id = parseTaskId(req.params.id);
      const existing = db
        .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
        .get(id, req.userId);
      if (!existing) {
        throw new HttpError(404, 'Task not found');
      }

      const data = updateTaskSchema.parse(req.body);
      const updates = [];
      const params = [];

      for (const field of ['title', 'description', 'status', 'priority', 'due_date']) {
        if (data[field] !== undefined) {
          updates.push(`${field} = ?`);
          params.push(data[field]);
        }
      }

      updates.push("updated_at = datetime('now')");
      params.push(id, req.userId);

      db.prepare(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`).run(
        ...params
      );

      const task = db
        .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
        .get(id, req.userId);

      emitToUser(req.userId, 'task:updated', task);
      return res.status(200).json({ task });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/:id', (req, res, next) => {
    try {
      const id = parseTaskId(req.params.id);
      const result = db
        .prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?')
        .run(id, req.userId);

      if (result.changes === 0) {
        throw new HttpError(404, 'Task not found');
      }

      emitToUser(req.userId, 'task:deleted', { id });
      return res.status(200).json({ id });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
