const express = require('express');
const { createAuthHelpers } = require('../middleware/auth');

const ALLOWED_STATUSES = new Set(['todo', 'in_progress', 'review', 'done']);
const ALLOWED_PRIORITIES = new Set(['low', 'medium', 'high']);

function createTasksRouter(db, realtime) {
  const router = express.Router();
  const { requireAuth } = createAuthHelpers(db);

  const checkMemberStmt = db.prepare(
    'SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?'
  );
  const findTaskStmt = db.prepare(`
    SELECT
      t.*,
      a.name AS assignee_name,
      a.email AS assignee_email,
      a.avatar_color AS assignee_color,
      c.name AS creator_name,
      (SELECT COUNT(*) FROM task_comments tc WHERE tc.task_id = t.id) AS comments_count
    FROM tasks t
    LEFT JOIN users a ON a.id = t.assignee_id
    JOIN users c ON c.id = t.created_by
    WHERE t.id = ?
  `);
  const insertTaskStmt = db.prepare(`
    INSERT INTO tasks (project_id, title, description, status, priority, assignee_id, created_by, due_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateTaskStmt = db.prepare(`
    UPDATE tasks
    SET title = ?, description = ?, status = ?, priority = ?, assignee_id = ?, due_date = ?
    WHERE id = ?
  `);
  const deleteTaskStmt = db.prepare('DELETE FROM tasks WHERE id = ?');
  const listCommentsStmt = db.prepare(`
    SELECT tc.*, u.name, u.email, u.avatar_color
    FROM task_comments tc
    JOIN users u ON u.id = tc.user_id
    WHERE tc.task_id = ?
    ORDER BY tc.id ASC
  `);
  const insertCommentStmt = db.prepare(
    'INSERT INTO task_comments (task_id, user_id, content) VALUES (?, ?, ?)'
  );
  const findCommentStmt = db.prepare(`
    SELECT tc.*, u.name, u.email, u.avatar_color
    FROM task_comments tc
    JOIN users u ON u.id = tc.user_id
    WHERE tc.id = ?
  `);

  router.use(requireAuth);

  router.post('/projects/:projectId/tasks', (req, res) => {
    const projectId = Number(req.params.projectId);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }
    if (!checkMemberStmt.get(projectId, req.user.id)) {
      return res.status(403).json({ error: 'You are not a member of this project' });
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const status = ALLOWED_STATUSES.has(req.body?.status) ? req.body.status : 'todo';
    const priority = ALLOWED_PRIORITIES.has(req.body?.priority)
      ? req.body.priority
      : 'medium';
    const dueDate =
      typeof req.body?.dueDate === 'string' && req.body.dueDate.trim()
        ? req.body.dueDate.trim()
        : null;

    let assigneeId = null;
    if (req.body?.assigneeId) {
      const candidate = Number(req.body.assigneeId);
      if (!checkMemberStmt.get(projectId, candidate)) {
        return res.status(400).json({ error: 'Assignee must be a member of the project' });
      }
      assigneeId = candidate;
    }

    if (title.length < 2) {
      return res.status(400).json({ error: 'Task title must be at least 2 characters' });
    }

    const result = insertTaskStmt.run(
      projectId,
      title,
      description,
      status,
      priority,
      assigneeId,
      req.user.id,
      dueDate
    );
    const task = findTaskStmt.get(Number(result.lastInsertRowid));

    if (assigneeId && assigneeId !== req.user.id) {
      realtime.notifyUser({
        userId: assigneeId,
        projectId,
        taskId: task.id,
        type: 'task_assigned',
        message: `${req.user.name} assigned you "${task.title}"`,
      });
    }
    realtime.broadcastToProject(projectId, 'task:created', { task });

    return res.status(201).json({ task });
  });

  router.patch('/tasks/:id', (req, res) => {
    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'Invalid task ID' });
    }
    const existing = findTaskStmt.get(taskId);
    if (!existing) {
      return res.status(404).json({ error: 'Task not found' });
    }
    if (!checkMemberStmt.get(existing.project_id, req.user.id)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const title =
      typeof req.body?.title === 'string' ? req.body.title.trim() : existing.title;
    const description =
      typeof req.body?.description === 'string'
        ? req.body.description.trim()
        : existing.description;
    const status =
      req.body?.status !== undefined ? req.body.status : existing.status;
    const priority =
      req.body?.priority !== undefined ? req.body.priority : existing.priority;
    const dueDate =
      req.body?.dueDate !== undefined
        ? req.body.dueDate
          ? String(req.body.dueDate).trim()
          : null
        : existing.due_date;

    if (title.length < 2) {
      return res.status(400).json({ error: 'Task title must be at least 2 characters' });
    }
    if (!ALLOWED_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    if (!ALLOWED_PRIORITIES.has(priority)) {
      return res.status(400).json({ error: 'Invalid priority' });
    }

    let assigneeId = existing.assignee_id;
    if (req.body?.assigneeId !== undefined) {
      if (req.body.assigneeId === null || req.body.assigneeId === '') {
        assigneeId = null;
      } else {
        const candidate = Number(req.body.assigneeId);
        if (!checkMemberStmt.get(existing.project_id, candidate)) {
          return res.status(400).json({ error: 'Assignee must be a project member' });
        }
        assigneeId = candidate;
      }
    }

    updateTaskStmt.run(title, description, status, priority, assigneeId, dueDate, taskId);
    const updated = findTaskStmt.get(taskId);

    if (assigneeId && assigneeId !== existing.assignee_id && assigneeId !== req.user.id) {
      realtime.notifyUser({
        userId: assigneeId,
        projectId: updated.project_id,
        taskId: updated.id,
        type: 'task_assigned',
        message: `${req.user.name} assigned you "${updated.title}"`,
      });
    } else if (status !== existing.status && assigneeId && assigneeId !== req.user.id) {
      realtime.notifyUser({
        userId: assigneeId,
        projectId: updated.project_id,
        taskId: updated.id,
        type: 'task_moved',
        message: `${req.user.name} moved "${updated.title}" to ${status.replace('_', ' ')}`,
      });
    }

    realtime.broadcastToProject(updated.project_id, 'task:updated', { task: updated });
    return res.json({ task: updated });
  });

  router.delete('/tasks/:id', (req, res) => {
    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'Invalid task ID' });
    }
    const existing = findTaskStmt.get(taskId);
    if (!existing) {
      return res.status(404).json({ error: 'Task not found' });
    }
    if (!checkMemberStmt.get(existing.project_id, req.user.id)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    deleteTaskStmt.run(taskId);
    realtime.broadcastToProject(existing.project_id, 'task:deleted', { taskId });
    return res.json({ ok: true });
  });

  router.get('/tasks/:id/comments', (req, res) => {
    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'Invalid task ID' });
    }
    const task = findTaskStmt.get(taskId);
    if (!task) {
      return res.status(404).json({ error: 'Task not found' });
    }
    if (!checkMemberStmt.get(task.project_id, req.user.id)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    return res.json({ comments: listCommentsStmt.all(taskId) });
  });

  router.post('/tasks/:id/comments', (req, res) => {
    const taskId = Number(req.params.id);
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({ error: 'Invalid task ID' });
    }
    const task = findTaskStmt.get(taskId);
    if (!task) {
      return res.status(404).json({ error: 'Task not found' });
    }
    if (!checkMemberStmt.get(task.project_id, req.user.id)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content) {
      return res.status(400).json({ error: 'Comment cannot be empty' });
    }

    const result = insertCommentStmt.run(taskId, req.user.id, content);
    const comment = findCommentStmt.get(Number(result.lastInsertRowid));

    const recipients = new Set();
    if (task.assignee_id && task.assignee_id !== req.user.id) recipients.add(task.assignee_id);
    if (task.created_by && task.created_by !== req.user.id) recipients.add(task.created_by);

    for (const recipientId of recipients) {
      realtime.notifyUser({
        userId: recipientId,
        projectId: task.project_id,
        taskId: task.id,
        type: 'task_comment',
        message: `${req.user.name} commented on "${task.title}"`,
      });
    }

    realtime.broadcastToProject(task.project_id, 'comment:created', {
      taskId: task.id,
      comment,
    });

    return res.status(201).json({ comment });
  });

  return router;
}

module.exports = { createTasksRouter };
