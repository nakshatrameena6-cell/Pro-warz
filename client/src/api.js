export class ApiError extends Error {
  constructor(status, message, fields = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

async function request(path, options = {}) {
  const { body, headers, skipAuthRedirect, ...rest } = options;
  const response = await fetch(`/api${path}`, {
    credentials: 'include',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...rest,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 401 && !skipAuthRedirect && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError(response.status, data.error || 'Request failed', data.fields || {});
  }

  return data;
}

export const api = {
  me: () => request('/auth/me', { skipAuthRedirect: true }),
  login: (email, password) =>
    request('/auth/login', { method: 'POST', body: { email, password }, skipAuthRedirect: true }),
  register: (email, password) =>
    request('/auth/register', { method: 'POST', body: { email, password }, skipAuthRedirect: true }),
  logout: () => request('/auth/logout', { method: 'POST', skipAuthRedirect: true }),
  listTasks: (params = {}) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value) search.set(key, value);
    }
    const qs = search.toString();
    return request(`/tasks${qs ? `?${qs}` : ''}`);
  },
  createTask: (payload) => request('/tasks', { method: 'POST', body: payload }),
  updateTask: (id, payload) => request(`/tasks/${id}`, { method: 'PATCH', body: payload }),
  deleteTask: (id) => request(`/tasks/${id}`, { method: 'DELETE' }),
};
