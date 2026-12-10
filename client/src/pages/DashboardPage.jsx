import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, ApiError } from '../api.js';
import TaskFormModal from '../components/TaskFormModal.jsx';

const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

const SORT_OPTIONS = [
  { value: 'created_at:desc', label: 'Newest first' },
  { value: 'due_date:asc', label: 'Due date (earliest)' },
  { value: 'due_date:desc', label: 'Due date (latest)' },
  { value: 'priority:desc', label: 'Priority (highest)' },
];

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isOverdue(task, todayIso) {
  if (!task.due_date || task.status === 'done') return false;
  return task.due_date.slice(0, 10) < todayIso;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  return dateStr.slice(0, 10);
}

export default function DashboardPage({ user, onLogout }) {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOption, setSortOption] = useState('created_at:desc');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const filtersRef = useRef({ statusFilter, priorityFilter, searchQuery });
  filtersRef.current = { statusFilter, priorityFilter, searchQuery };

  const loadTasks = useCallback(async () => {
    setError('');
    setLoading(true);
    const [sort, order] = sortOption.split(':');
    try {
      const data = await api.listTasks({
        status: statusFilter,
        priority: priorityFilter,
        q: searchQuery.trim(),
        sort,
        order,
      });
      setTasks(data.tasks);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, priorityFilter, searchQuery, sortOption]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadTasks();
    }, searchQuery ? 200 : 0);
    return () => clearTimeout(timer);
  }, [loadTasks, searchQuery]);

  useEffect(() => {
    const socket = io('/', { withCredentials: true });

    const matchesCurrentFilters = (task) => {
      const { statusFilter: st, priorityFilter: pr, searchQuery: q } = filtersRef.current;
      if (st && task.status !== st) return false;
      if (pr && task.priority !== pr) return false;
      if (q.trim() && !task.title.toLowerCase().includes(q.trim().toLowerCase())) return false;
      return true;
    };

    socket.on('task:created', (task) => {
      if (!matchesCurrentFilters(task)) return;
      setTasks((prev) => (prev.some((t) => t.id === task.id) ? prev : [task, ...prev]));
    });

    socket.on('task:updated', (task) => {
      setTasks((prev) => {
        const exists = prev.some((t) => t.id === task.id);
        if (!matchesCurrentFilters(task)) {
          return exists ? prev.filter((t) => t.id !== task.id) : prev;
        }
        if (!exists) return [task, ...prev];
        return prev.map((t) => (t.id === task.id ? task : t));
      });
    });

    socket.on('task:deleted', ({ id }) => {
      setTasks((prev) => prev.filter((t) => t.id !== id));
    });

    return () => {
      socket.disconnect();
    };
  }, [user.id]);

  async function handleSaveTask(payload) {
    if (editingTask) {
      const { task } = await api.updateTask(editingTask.id, payload);
      setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)));
    } else {
      const { task } = await api.createTask(payload);
      setTasks((prev) => (prev.some((t) => t.id === task.id) ? prev : [task, ...prev]));
    }
  }

  async function handleQuickStatus(task, nextStatus) {
    setBusyId(task.id);
    setError('');
    try {
      const { task: updated } = await api.updateTask(task.id, { status: nextStatus });
      setTasks((prev) => {
        if (statusFilter && updated.status !== statusFilter) {
          return prev.filter((t) => t.id !== updated.id);
        }
        return prev.map((t) => (t.id === updated.id ? updated : t));
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update status');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id) {
    setBusyId(id);
    setError('');
    try {
      await api.deleteTask(id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete task');
    } finally {
      setBusyId(null);
    }
  }

  async function handleLogout() {
    await api.logout().catch(() => {});
    onLogout();
  }

  const todayIso = useMemo(() => getTodayIso(), []);
  const hasActiveFilters = Boolean(statusFilter || priorityFilter || searchQuery.trim());

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <h1 className="app-title">Tasks</h1>
            <span className="user-email">{user.email}</span>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingTask(null);
                setModalOpen(true);
              }}
            >
              New task
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleLogout}>
              Log out
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        <section className="toolbar" aria-label="Filter and sort tasks">
          <div className="field toolbar-search">
            <label htmlFor="filter-search">Search</label>
            <input
              id="filter-search"
              type="search"
              placeholder="Search by title..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="filter-status">Status</label>
            <select
              id="filter-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="done">Done</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="filter-priority">Priority</label>
            <select
              id="filter-priority"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
            >
              <option value="">All priorities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="filter-sort">Sort by</label>
            <select
              id="filter-sort"
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value)}
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </section>

        {error && (
          <div className="alert-error" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn-ghost" onClick={loadTasks}>
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="state-box">
            <p className="muted-text">Loading tasks...</p>
          </div>
        ) : tasks.length === 0 ? (
          <div className="state-box">
            <p className="state-title">
              {hasActiveFilters ? 'No tasks match your filters' : 'No tasks yet'}
            </p>
            <p className="muted-text">
              {hasActiveFilters
                ? 'Try clearing your search or filter selections.'
                : 'Create your first task to start tracking progress.'}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setStatusFilter('');
                  setPriorityFilter('');
                  setSearchQuery('');
                }}
              >
                Clear filters
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setEditingTask(null);
                  setModalOpen(true);
                }}
              >
                Create task
              </button>
            )}
          </div>
        ) : (
          <ul className="task-list">
            {tasks.map((task) => {
              const overdue = isOverdue(task, todayIso);
              const isBusy = busyId === task.id;
              return (
                <li
                  key={task.id}
                  className={`task-card ${task.status === 'done' ? 'task-done' : ''}`}
                >
                  <div className="task-main">
                    <div className="task-header">
                      <h2 className="task-title">{task.title}</h2>
                      <div className="badge-row">
                        <span className={`badge badge-priority-${task.priority}`}>
                          {PRIORITY_LABELS[task.priority]}
                        </span>
                        {overdue && <span className="badge badge-overdue">Overdue</span>}
                      </div>
                    </div>

                    {task.description && <p className="task-desc">{task.description}</p>}

                    <div className="task-meta">
                      {task.due_date ? (
                        <span className={overdue ? 'due-overdue' : 'muted-text'}>
                          Due {formatDate(task.due_date)}
                        </span>
                      ) : (
                        <span className="muted-text">No due date</span>
                      )}
                    </div>
                  </div>

                  <div className="task-controls">
                    <div className="status-control">
                      <label htmlFor={`status-${task.id}`} className="sr-only">
                        Status for {task.title}
                      </label>
                      <select
                        id={`status-${task.id}`}
                        value={task.status}
                        disabled={isBusy}
                        onChange={(e) => handleQuickStatus(task, e.target.value)}
                      >
                        <option value="todo">To do</option>
                        <option value="in_progress">In progress</option>
                        <option value="done">Done</option>
                      </select>
                    </div>

                    <div className="task-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingTask(task);
                          setModalOpen(true);
                        }}
                      >
                        Edit
                      </button>

                      {confirmDeleteId === task.id ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-danger"
                            disabled={isBusy}
                            onClick={() => handleDelete(task.id)}
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-ghost-danger"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(task.id)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>

      {modalOpen && (
        <TaskFormModal
          task={editingTask}
          onClose={() => {
            setModalOpen(false);
            setEditingTask(null);
          }}
          onSave={handleSaveTask}
        />
      )}
    </div>
  );
}
