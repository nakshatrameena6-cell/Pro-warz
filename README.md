# Task Manager

Full-stack task management web application built with Node.js, Express, SQLite, Socket.IO, and React.

## Requirements

- Node.js 20+
- npm 10+

## Setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. Create a `.env` file from `.env.example` and set a strong `JWT_SECRET`:

   ```sh
   cp .env.example .env
   ```

## Environment Variables

- `PORT` - Server port (default: `3001`)
- `JWT_SECRET` - Signing secret for JWT session cookies (required in production, at least 16 characters)
- `NODE_ENV` - `development`, `production`, or `test`
- `CLIENT_ORIGIN` - Allowed CORS origin for the client (default: `http://localhost:5173`)
- `DB_PATH` - SQLite database file path (default: `./server/data/tasks.db`)

## Running

Development (runs Express API and Vite dev server with proxy):

```sh
npm run dev
```

Production (builds client and serves both client and API from Express):

```sh
npm run build
npm start
```

Tests (runs server Vitest suite against an in-memory SQLite database):

```sh
npm test
```

## API Endpoints

### Auth
- `POST /api/auth/register` - Register user (`{ email, password }`)
- `POST /api/auth/login` - Sign in (`{ email, password }`)
- `POST /api/auth/logout` - Sign out
- `GET /api/auth/me` - Get current authenticated user

### Tasks (requires session cookie)
- `POST /api/tasks` - Create task (`title`, `description`, `status`, `priority`, `due_date`)
- `GET /api/tasks` - List tasks (query: `status`, `priority`, `q`, `sort=due_date|created_at|priority`, `order=asc|desc`)
- `GET /api/tasks/:id` - Get single task
- `PATCH /api/tasks/:id` - Update task fields
- `DELETE /api/tasks/:id` - Delete task
