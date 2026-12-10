import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as createClient } from 'socket.io-client';
import { createDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createSocketServer } from '../src/socket.js';

const testConfig = {
  nodeEnv: 'test',
  isProd: false,
  port: 0,
  jwtSecret: 'test-secret-for-vitest-1234',
  clientOrigin: 'http://localhost:5173',
  dbPath: ':memory:',
  rootDir: process.cwd(),
};

function createTestContext() {
  const db = createDatabase(':memory:');
  const httpServer = http.createServer();
  const io = createSocketServer(httpServer, testConfig);
  const app = createApp({ db, config: testConfig, io });
  httpServer.on('request', app);
  return { db, httpServer, io, app };
}

async function registerAgent(app, email, password = 'password123') {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({ email, password });
  expect(res.status).toBe(201);
  return { agent, cookie: res.headers['set-cookie'][0], user: res.body.user };
}

describe('Auth and Tasks API', () => {
  let ctx;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(async () => {
    await new Promise((resolve) => {
      ctx.io.close(() => {
        if (ctx.httpServer.listening) {
          ctx.httpServer.close(resolve);
        } else {
          resolve();
        }
      });
    });
    ctx.db.close();
  });

  it('registers, logs in, reads current user, and logs out', async () => {
    const agent = request.agent(ctx.app);

    const badReg = await agent
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'short' });
    expect(badReg.status).toBe(400);
    expect(badReg.body.error).toBeTruthy();

    const reg = await agent
      .post('/api/auth/register')
      .send({ email: 'Alice@Example.com', password: 'password123' });
    expect(reg.status).toBe(201);
    expect(reg.body.user.email).toBe('alice@example.com');
    expect(reg.headers['set-cookie'][0]).toContain('HttpOnly');

    const dup = await request(ctx.app)
      .post('/api/auth/register')
      .send({ email: 'alice@example.com', password: 'password123' });
    expect(dup.status).toBe(409);

    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('alice@example.com');

    const logout = await agent.post('/api/auth/logout');
    expect(logout.status).toBe(200);

    const meAfterLogout = await agent.get('/api/auth/me');
    expect(meAfterLogout.status).toBe(401);

    const badLogin = await agent
      .post('/api/auth/login')
      .send({ email: 'alice@example.com', password: 'wrongpassword' });
    expect(badLogin.status).toBe(401);

    const login = await agent
      .post('/api/auth/login')
      .send({ email: 'alice@example.com', password: 'password123' });
    expect(login.status).toBe(200);
    expect(login.body.user.email).toBe('alice@example.com');
  });

  it('rejects unauthenticated requests to task routes with 401', async () => {
    const list = await request(ctx.app).get('/api/tasks');
    expect(list.status).toBe(401);

    const create = await request(ctx.app).post('/api/tasks').send({ title: 'Test' });
    expect(create.status).toBe(401);

    const getOne = await request(ctx.app).get('/api/tasks/1');
    expect(getOne.status).toBe(401);

    const update = await request(ctx.app).patch('/api/tasks/1').send({ title: 'Updated' });
    expect(update.status).toBe(401);

    const del = await request(ctx.app).delete('/api/tasks/1');
    expect(del.status).toBe(401);
  });

  it('supports full task CRUD and blocks cross-user access with 404', async () => {
    const alice = await registerAgent(ctx.app, 'alice@example.com');
    const bob = await registerAgent(ctx.app, 'bob@example.com');

    const invalid = await alice.agent.post('/api/tasks').send({ title: '   ' });
    expect(invalid.status).toBe(400);

    const created = await alice.agent.post('/api/tasks').send({
      title: 'Write report',
      description: 'Draft Q4 summary',
      priority: 'high',
      due_date: '2026-12-20',
    });
    expect(created.status).toBe(201);
    const taskId = created.body.task.id;
    expect(created.body.task.user_id).toBe(alice.user.id);

    const fetched = await alice.agent.get(`/api/tasks/${taskId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.task.title).toBe('Write report');

    const bobList = await bob.agent.get('/api/tasks');
    expect(bobList.status).toBe(200);
    expect(bobList.body.tasks).toEqual([]);

    const bobRead = await bob.agent.get(`/api/tasks/${taskId}`);
    expect(bobRead.status).toBe(404);

    const bobPatch = await bob.agent.patch(`/api/tasks/${taskId}`).send({ status: 'done' });
    expect(bobPatch.status).toBe(404);

    const bobDelete = await bob.agent.delete(`/api/tasks/${taskId}`);
    expect(bobDelete.status).toBe(404);

    const updated = await alice.agent
      .patch(`/api/tasks/${taskId}`)
      .send({ status: 'in_progress', title: 'Write final report' });
    expect(updated.status).toBe(200);
    expect(updated.body.task.status).toBe('in_progress');
    expect(updated.body.task.title).toBe('Write final report');

    const deleted = await alice.agent.delete(`/api/tasks/${taskId}`);
    expect(deleted.status).toBe(200);

    const afterDelete = await alice.agent.get(`/api/tasks/${taskId}`);
    expect(afterDelete.status).toBe(404);
  });

  it('filters by status, priority, search query, and sorts by due_date', async () => {
    const alice = await registerAgent(ctx.app, 'alice@example.com');

    await alice.agent.post('/api/tasks').send({
      title: 'Alpha task',
      status: 'todo',
      priority: 'low',
      due_date: '2026-12-30',
    });
    await alice.agent.post('/api/tasks').send({
      title: 'Beta urgent',
      status: 'in_progress',
      priority: 'high',
      due_date: '2026-12-15',
    });
    await alice.agent.post('/api/tasks').send({
      title: 'Gamma no due date',
      status: 'todo',
      priority: 'high',
    });

    const byStatus = await alice.agent.get('/api/tasks?status=todo');
    expect(byStatus.body.tasks).toHaveLength(2);

    const byPriorityAndSearch = await alice.agent.get('/api/tasks?priority=high&q=Beta');
    expect(byPriorityAndSearch.body.tasks).toHaveLength(1);
    expect(byPriorityAndSearch.body.tasks[0].title).toBe('Beta urgent');

    const sortedByDue = await alice.agent.get('/api/tasks?sort=due_date&order=asc');
    expect(sortedByDue.body.tasks.map((t) => t.title)).toEqual([
      'Beta urgent',
      'Alpha task',
      'Gamma no due date',
    ]);
  });

  it('emits real-time events only to the owning user sockets', async () => {
    await new Promise((resolve) => ctx.httpServer.listen(0, resolve));
    const { port } = ctx.httpServer.address();
    const baseUrl = `http://localhost:${port}`;

    const alice = await registerAgent(ctx.app, 'alice@example.com');
    const bob = await registerAgent(ctx.app, 'bob@example.com');

    const connectSocket = (cookie) =>
      new Promise((resolve, reject) => {
        const socket = createClient(baseUrl, {
          extraHeaders: cookie ? { cookie } : {},
          transports: ['websocket'],
        });
        socket.on('connect', () => resolve(socket));
        socket.on('connect_error', reject);
      });

    await expect(connectSocket('')).rejects.toThrow();

    const aliceSock = await connectSocket(alice.cookie);
    const bobSock = await connectSocket(bob.cookie);

    const aliceEvents = [];
    const bobEvents = [];

    aliceSock.on('task:created', (t) => aliceEvents.push(['created', t.id]));
    aliceSock.on('task:updated', (t) => aliceEvents.push(['updated', t.status]));
    aliceSock.on('task:deleted', (p) => aliceEvents.push(['deleted', p.id]));

    bobSock.on('task:created', (t) => bobEvents.push(['created', t.id]));
    bobSock.on('task:updated', (t) => bobEvents.push(['updated', t.status]));
    bobSock.on('task:deleted', (p) => bobEvents.push(['deleted', p.id]));

    const created = await alice.agent.post('/api/tasks').send({ title: 'Socket test' });
    const id = created.body.task.id;
    await alice.agent.patch(`/api/tasks/${id}`).send({ status: 'done' });
    await alice.agent.delete(`/api/tasks/${id}`);

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(aliceEvents).toEqual([
      ['created', id],
      ['updated', 'done'],
      ['deleted', id],
    ]);
    expect(bobEvents).toEqual([]);

    aliceSock.disconnect();
    bobSock.disconnect();
  });
});
