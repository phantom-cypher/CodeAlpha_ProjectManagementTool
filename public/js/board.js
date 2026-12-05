import {
  apiFetch,
  escapeHtml,
  formatTime,
  getInitials,
  showToast,
} from './api.js';

const COLUMNS = [
  { id: 'todo', label: 'To Do' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'review', label: 'In Review' },
  { id: 'done', label: 'Done' },
];

const state = {
  user: null,
  allUsers: [],
  projects: [],
  activeProjectId: null,
  activeProject: null,
  members: [],
  tasks: [],
  filterAssignee: 'all',
  filterQuery: '',
  notifications: [],
  unreadCount: 0,
  notifOpen: false,
  openTaskId: null,
  ws: null,
  wsConnected: false,
};

function renderTopbar() {
  const right = document.getElementById('topbar-right');
  right.innerHTML = `
    <span class="ws-pill ${state.wsConnected ? 'live' : ''}">
      <span class="ws-dot"></span>
      <span>${state.wsConnected ? 'Live' : 'Connecting'}</span>
    </span>

    <button class="btn btn-outline btn-sm notif-btn" id="notif-toggle-btn" type="button">
      <span>Notifications</span>
      ${
        state.unreadCount > 0
          ? `<span class="notif-badge">${state.unreadCount}</span>`
          : ''
      }
    </button>

    <div class="avatar" style="background:${escapeHtml(state.user.avatar_color)}" title="${escapeHtml(state.user.name)}">
      ${escapeHtml(getInitials(state.user.name))}
    </div>
    <span style="font-size:0.88rem;font-weight:600;">${escapeHtml(state.user.name)}</span>
    <button class="btn btn-outline btn-sm" id="logout-btn" type="button">Sign out</button>

    ${
      state.notifOpen
        ? `
          <div class="notif-popover">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.6rem;">
              <strong>Notifications</strong>
              <button class="btn btn-outline btn-sm" id="mark-all-read-btn" type="button">Mark all read</button>
            </div>
            ${
              state.notifications.length === 0
                ? '<div style="font-size:0.86rem;color:var(--ink-muted);padding:0.75rem 0;">No notifications yet.</div>'
                : state.notifications
                    .map(
                      (n) => `
                  <div class="notif-item ${n.is_read ? '' : 'unread'}" data-notif-id="${n.id}" data-project-id="${n.project_id || ''}" data-task-id="${n.task_id || ''}">
                    <div>${escapeHtml(n.message)}</div>
                    <div style="font-size:0.75rem;color:var(--ink-muted);margin-top:0.2rem;">${escapeHtml(formatTime(n.created_at))}</div>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        `
        : ''
    }
  `;

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/auth.html';
  });

  document.getElementById('notif-toggle-btn').addEventListener('click', () => {
    state.notifOpen = !state.notifOpen;
    renderTopbar();
  });

  const markAllBtn = document.getElementById('mark-all-read-btn');
  if (markAllBtn) {
    markAllBtn.addEventListener('click', async () => {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      await loadNotifications();
    });
  }

  right.querySelectorAll('.notif-item').forEach((el) => {
    el.addEventListener('click', async () => {
      const id = Number(el.dataset.notifId);
      const projectId = Number(el.dataset.projectId);
      const taskId = Number(el.dataset.taskId);
      await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      state.notifOpen = false;
      await loadNotifications();
      if (projectId && projectId !== state.activeProjectId) {
        await selectProject(projectId);
      }
      if (taskId) {
        await openTaskModal(taskId);
      }
    });
  });
}

function renderSidebar() {
  const list = document.getElementById('project-list');
  if (!state.projects.length) {
    list.innerHTML =
      '<div style="font-size:0.85rem;color:var(--ink-muted);">No projects yet. Create one to start!</div>';
  } else {
    list.innerHTML = state.projects
      .map(
        (p) => `
        <button
          class="project-item ${p.id === state.activeProjectId ? 'active' : ''}"
          data-project-id="${p.id}"
          type="button"
        >
          <span>${escapeHtml(p.name)}</span>
          <span class="col-count">${p.tasks_count}</span>
        </button>
      `
      )
      .join('');

    list.querySelectorAll('.project-item').forEach((btn) => {
      btn.addEventListener('click', () => selectProject(Number(btn.dataset.projectId)));
    });
  }

  const membersPanel = document.getElementById('members-panel');
  if (!state.activeProject) {
    membersPanel.style.display = 'none';
    return;
  }

  membersPanel.style.display = 'block';
  document.getElementById('member-list').innerHTML = state.members
    .map(
      (m) => `
      <div class="member-row">
        <div class="avatar avatar-sm" style="background:${escapeHtml(m.avatar_color)}">
          ${escapeHtml(getInitials(m.name))}
        </div>
        <div style="min-width:0;">
          <div style="font-weight:600;">${escapeHtml(m.name)}</div>
          <div style="font-size:0.75rem;color:var(--ink-muted);">${escapeHtml(m.role)}</div>
        </div>
      </div>
    `
    )
    .join('');

  const memberIds = new Set(state.members.map((m) => m.id));
  const candidates = state.allUsers.filter((u) => !memberIds.has(u.id));
  const select = document.getElementById('add-member-select');
  select.innerHTML = `<option value="">Invite teammate...</option>${candidates
    .map(
      (u) => `<option value="${u.id}">${escapeHtml(u.name)} (${escapeHtml(u.email)})</option>`
    )
    .join('')}`;
}

function renderBoard() {
  const main = document.getElementById('board-main');
  if (!state.activeProject) {
    main.innerHTML = `
      <div style="margin:auto;text-align:center;max-width:420px;background:var(--surface);padding:2.5rem;border-radius:var(--radius);border:1px solid var(--border);">
        <h2 style="margin:0 0 0.5rem;">Create your first group project</h2>
        <p style="margin:0 0 1.25rem;color:var(--ink-muted);">Collaborate on boards, assign tasks to teammates, and track progress in real time.</p>
        <button class="btn btn-primary" id="empty-new-proj-btn" type="button">+ Create Group Project</button>
      </div>
    `;
    document
      .getElementById('empty-new-proj-btn')
      .addEventListener('click', openCreateProjectModal);
    return;
  }

  const query = state.filterQuery.toLowerCase();
  const filteredTasks = state.tasks.filter((t) => {
    if (state.filterAssignee === 'unassigned' && t.assignee_id !== null) return false;
    if (
      state.filterAssignee !== 'all' &&
      state.filterAssignee !== 'unassigned' &&
      t.assignee_id !== Number(state.filterAssignee)
    ) {
      return false;
    }
    if (
      query &&
      !t.title.toLowerCase().includes(query) &&
      !t.description.toLowerCase().includes(query)
    ) {
      return false;
    }
    return true;
  });

  main.innerHTML = `
    <div class="board-header">
      <div>
        <h1>${escapeHtml(state.activeProject.name)}</h1>
        <p style="margin:0.2rem 0 0;color:var(--ink-muted);font-size:0.9rem;">
          ${escapeHtml(state.activeProject.description || 'Collaborative project board')}
        </p>
      </div>
      <div class="board-controls">
        <input class="input" id="task-search" style="width:200px;" type="search" value="${escapeHtml(state.filterQuery)}" placeholder="Filter tasks..." />
        <select class="select" id="assignee-filter" style="width:170px;">
          <option value="all">All assignees</option>
          <option value="unassigned" ${state.filterAssignee === 'unassigned' ? 'selected' : ''}>Unassigned</option>
          ${state.members
            .map(
              (m) => `<option value="${m.id}" ${Number(state.filterAssignee) === m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
            )
            .join('')}
        </select>
        <button class="btn btn-primary" id="new-task-btn" type="button">+ New Task</button>
      </div>
    </div>

    <div class="kanban-grid">
      ${COLUMNS.map((col) => {
        const colTasks = filteredTasks.filter((t) => t.status === col.id);
        return `
          <section class="kanban-col" data-status="${col.id}">
            <div class="col-header">
              <span>${col.label}</span>
              <span class="col-count">${colTasks.length}</span>
            </div>
            ${colTasks
              .map(
                (t) => `
              <article class="task-card" draggable="true" data-task-id="${t.id}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
                  <span class="badge prio-${t.priority}">${t.priority}</span>
                  ${t.due_date ? `<span style="font-size:0.75rem;color:var(--ink-muted);">Due ${escapeHtml(t.due_date)}</span>` : ''}
                </div>
                <strong style="font-size:0.94rem;">${escapeHtml(t.title)}</strong>
                <div class="task-footer">
                  <div style="display:flex;align-items:center;gap:0.4rem;">
                    ${
                      t.assignee_name
                        ? `
                          <span class="avatar avatar-sm" style="background:${escapeHtml(t.assignee_color)}">${escapeHtml(getInitials(t.assignee_name))}</span>
                          <span>${escapeHtml(t.assignee_name.split(' ')[0])}</span>
                        `
                        : '<span>Unassigned</span>'
                    }
                  </div>
                  <span>${t.comments_count} comments</span>
                </div>
              </article>
            `
              )
              .join('')}
          </section>
        `;
      }).join('')}
    </div>
  `;

  document.getElementById('task-search').addEventListener('input', (e) => {
    state.filterQuery = e.target.value;
    renderBoard();
    const el = document.getElementById('task-search');
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });

  document.getElementById('assignee-filter').addEventListener('change', (e) => {
    state.filterAssignee = e.target.value;
    renderBoard();
  });

  document.getElementById('new-task-btn').addEventListener('click', openCreateTaskModal);

  main.querySelectorAll('.task-card').forEach((card) => {
    const taskId = Number(card.dataset.taskId);
    card.addEventListener('click', () => openTaskModal(taskId));
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', String(taskId));
    });
  });

  main.querySelectorAll('.kanban-col').forEach((col) => {
    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      col.classList.add('drag-over');
    });
    col.addEventListener('dragleave', () => {
      col.classList.remove('drag-over');
    });
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      const taskId = Number(e.dataTransfer.getData('text/plain'));
      const newStatus = col.dataset.status;
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task || task.status === newStatus) return;

      try {
        await apiFetch(`/api/tasks/${taskId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: newStatus }),
        });
        await selectProject(state.activeProjectId);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function closeModal() {
  state.openTaskId = null;
  document.getElementById('modal-root').innerHTML = '';
}

function openCreateProjectModal() {
  const modalRoot = document.getElementById('modal-root');
  const others = state.allUsers.filter((u) => u.id !== state.user.id);
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal">
        <div class="modal-header">
          <h2 style="margin:0;">Create Group Project</h2>
          <button class="btn btn-outline btn-sm" id="close-modal-btn" type="button">Close</button>
        </div>
        <form id="create-project-form" style="display:grid;gap:0.9rem;">
          <div class="field">
            <label for="proj-name">Project Name</label>
            <input class="input" id="proj-name" required minlength="2" placeholder="Sprint 14 Launch" />
          </div>
          <div class="field">
            <label for="proj-desc">Description</label>
            <textarea class="textarea" id="proj-desc" placeholder="Goals, scope, or links..."></textarea>
          </div>
          <div class="field">
            <label>Invite Team Members</label>
            <div style="display:grid;gap:0.35rem;max-height:140px;overflow-y:auto;">
              ${others
                .map(
                  (u) => `
                <label style="display:flex;align-items:center;gap:0.5rem;font-weight:500;">
                  <input type="checkbox" name="memberIds" value="${u.id}" />
                  <span>${escapeHtml(u.name)} (${escapeHtml(u.email)})</span>
                </label>
              `
                )
                .join('')}
            </div>
          </div>
          <button class="btn btn-primary" type="submit">Create Project</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('close-modal-btn').addEventListener('click', closeModal);
  document.getElementById('create-project-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const memberIds = Array.from(
      document.querySelectorAll('input[name="memberIds"]:checked')
    ).map((el) => Number(el.value));

    try {
      const data = await apiFetch('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('proj-name').value.trim(),
          description: document.getElementById('proj-desc').value.trim(),
          memberIds,
        }),
      });
      closeModal();
      showToast(`Created "${data.project.name}"`);
      await loadProjects(data.project.id);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function openCreateTaskModal() {
  const modalRoot = document.getElementById('modal-root');
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal">
        <div class="modal-header">
          <h2 style="margin:0;">New Task</h2>
          <button class="btn btn-outline btn-sm" id="close-modal-btn" type="button">Close</button>
        </div>
        <form id="create-task-form" style="display:grid;gap:0.9rem;">
          <div class="field">
            <label for="task-title">Task Title</label>
            <input class="input" id="task-title" required minlength="2" placeholder="Implement dark mode toggle" />
          </div>
          <div class="field">
            <label for="task-desc">Description</label>
            <textarea class="textarea" id="task-desc" placeholder="Acceptance criteria and notes..."></textarea>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="task-status">Column</label>
              <select class="select" id="task-status">
                ${COLUMNS.map((c) => `<option value="${c.id}">${c.label}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="task-priority">Priority</label>
              <select class="select" id="task-priority">
                <option value="low">Low</option>
                <option value="medium" selected>Medium</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="task-assignee">Assign To</label>
              <select class="select" id="task-assignee">
                <option value="">Unassigned</option>
                ${state.members
                  .map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="task-due">Due Date</label>
              <input class="input" id="task-due" type="date" />
            </div>
          </div>
          <button class="btn btn-primary" type="submit">Create Task</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('close-modal-btn').addEventListener('click', closeModal);
  document.getElementById('create-task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const assigneeRaw = document.getElementById('task-assignee').value;
    try {
      await apiFetch(`/api/projects/${state.activeProjectId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: document.getElementById('task-title').value.trim(),
          description: document.getElementById('task-desc').value.trim(),
          status: document.getElementById('task-status').value,
          priority: document.getElementById('task-priority').value,
          assigneeId: assigneeRaw ? Number(assigneeRaw) : null,
          dueDate: document.getElementById('task-due').value || null,
        }),
      });
      closeModal();
      showToast('Task created');
      await loadProjects(state.activeProjectId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function openTaskModal(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  state.openTaskId = taskId;

  const { comments } = await apiFetch(`/api/tasks/${taskId}/comments`);
  const modalRoot = document.getElementById('modal-root');

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal">
        <div class="modal-header">
          <span class="badge prio-${task.priority}">${task.priority} priority</span>
          <button class="btn btn-outline btn-sm" id="close-modal-btn" type="button">Close</button>
        </div>

        <form id="edit-task-form" style="display:grid;gap:0.85rem;">
          <div class="field">
            <label for="edit-task-title">Title</label>
            <input class="input" id="edit-task-title" required minlength="2" value="${escapeHtml(task.title)}" />
          </div>
          <div class="field">
            <label for="edit-task-desc">Description</label>
            <textarea class="textarea" id="edit-task-desc">${escapeHtml(task.description)}</textarea>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="edit-task-status">Status</label>
              <select class="select" id="edit-task-status">
                ${COLUMNS.map(
                  (c) => `<option value="${c.id}" ${task.status === c.id ? 'selected' : ''}>${c.label}</option>`
                ).join('')}
              </select>
            </div>
            <div class="field">
              <label for="edit-task-priority">Priority</label>
              <select class="select" id="edit-task-priority">
                <option value="low" ${task.priority === 'low' ? 'selected' : ''}>Low</option>
                <option value="medium" ${task.priority === 'medium' ? 'selected' : ''}>Medium</option>
                <option value="high" ${task.priority === 'high' ? 'selected' : ''}>High</option>
              </select>
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="edit-task-assignee">Assignee</label>
              <select class="select" id="edit-task-assignee">
                <option value="">Unassigned</option>
                ${state.members
                  .map(
                    (m) => `<option value="${m.id}" ${task.assignee_id === m.id ? 'selected' : ''}>${escapeHtml(m.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="edit-task-due">Due Date</label>
              <input class="input" id="edit-task-due" type="date" value="${escapeHtml(task.due_date || '')}" />
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;">
            <button class="btn btn-danger btn-sm" id="delete-task-btn" type="button">Delete Task</button>
            <button class="btn btn-primary btn-sm" type="submit">Save Changes</button>
          </div>
        </form>

        <div style="border-top:1px solid var(--border);padding-top:0.9rem;display:grid;gap:0.75rem;">
          <strong>Discussion (${comments.length})</strong>
          <div style="display:grid;gap:0.5rem;">
            ${
              comments.length === 0
                ? '<div style="font-size:0.85rem;color:var(--ink-muted);">No comments yet. Start the discussion below.</div>'
                : comments
                    .map(
                      (c) => `
                  <div class="comment-box">
                    <div style="display:flex;justify-content:space-between;font-size:0.78rem;color:var(--ink-muted);margin-bottom:0.2rem;">
                      <strong style="color:var(--ink);">${escapeHtml(c.name)}</strong>
                      <span>${escapeHtml(formatTime(c.created_at))}</span>
                    </div>
                    <div>${escapeHtml(c.content)}</div>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
          <form id="task-comment-form" style="display:flex;gap:0.5rem;">
            <input class="input" id="task-comment-input" required placeholder="Write a comment for your team..." />
            <button class="btn btn-primary btn-sm" type="submit">Send</button>
          </form>
        </div>
      </div>
    </div>
  `;

  document.getElementById('close-modal-btn').addEventListener('click', closeModal);

  document.getElementById('edit-task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const assigneeRaw = document.getElementById('edit-task-assignee').value;
    try {
      await apiFetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: document.getElementById('edit-task-title').value.trim(),
          description: document.getElementById('edit-task-desc').value.trim(),
          status: document.getElementById('edit-task-status').value,
          priority: document.getElementById('edit-task-priority').value,
          assigneeId: assigneeRaw ? Number(assigneeRaw) : null,
          dueDate: document.getElementById('edit-task-due').value || null,
        }),
      });
      showToast('Task updated');
      await selectProject(state.activeProjectId);
      await openTaskModal(taskId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('delete-task-btn').addEventListener('click', async () => {
    try {
      await apiFetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
      closeModal();
      showToast('Task deleted');
      await loadProjects(state.activeProjectId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('task-comment-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('task-comment-input');
    const content = input.value.trim();
    if (!content) return;

    try {
      await apiFetch(`/api/tasks/${taskId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      input.value = '';
      await selectProject(state.activeProjectId);
      await openTaskModal(taskId);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

async function selectProject(projectId) {
  state.activeProjectId = projectId;
  const data = await apiFetch(`/api/projects/${projectId}`);
  state.activeProject = data.project;
  state.members = data.members;
  state.tasks = data.tasks;

  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: 'subscribe', projectId }));
  }

  renderSidebar();
  renderBoard();
}

async function loadProjects(preferredId = null) {
  const { projects } = await apiFetch('/api/projects');
  state.projects = projects;
  if (projects.length === 0) {
    state.activeProjectId = null;
    state.activeProject = null;
    state.members = [];
    state.tasks = [];
    renderSidebar();
    renderBoard();
    return;
  }

  const targetId =
    preferredId && projects.some((p) => p.id === preferredId)
      ? preferredId
      : state.activeProjectId && projects.some((p) => p.id === state.activeProjectId)
        ? state.activeProjectId
        : projects[0].id;

  await selectProject(targetId);
}

async function loadNotifications() {
  const data = await apiFetch('/api/notifications');
  state.notifications = data.notifications;
  state.unreadCount = data.unread_count;
  renderTopbar();
}

function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
  state.ws = ws;

  ws.addEventListener('open', () => {
    state.wsConnected = true;
    renderTopbar();
    if (state.activeProjectId) {
      ws.send(JSON.stringify({ type: 'subscribe', projectId: state.activeProjectId }));
    }
  });

  ws.addEventListener('close', () => {
    state.wsConnected = false;
    renderTopbar();
    setTimeout(connectWebSocket, 3000);
  });

  ws.addEventListener('message', async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'notification:new' && msg.notification) {
        showToast(msg.notification.message);
        await loadNotifications();
      } else if (
        msg.type === 'project:updated' &&
        msg.projectId === state.activeProjectId
      ) {
        await selectProject(state.activeProjectId);
        if (state.openTaskId && msg.event === 'comment:created') {
          await openTaskModal(state.openTaskId);
        }
      }
    } catch {
      // Ignore malformed messages
    }
  });
}

document
  .getElementById('new-project-btn')
  .addEventListener('click', openCreateProjectModal);

document.getElementById('add-member-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const userId = document.getElementById('add-member-select').value;
  if (!userId || !state.activeProjectId) return;

  try {
    await apiFetch(`/api/projects/${state.activeProjectId}/members`, {
      method: 'POST',
      body: JSON.stringify({ userId: Number(userId) }),
    });
    showToast('Member added to project');
    await selectProject(state.activeProjectId);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function bootstrap() {
  try {
    const me = await apiFetch('/api/auth/me');
    state.user = me.user;
  } catch {
    window.location.href = '/auth.html';
    return;
  }

  const [{ users }] = await Promise.all([
    apiFetch('/api/auth/users'),
    loadNotifications(),
  ]);
  state.allUsers = users;
  renderTopbar();
  await loadProjects();
  connectWebSocket();
}

await bootstrap();
