const express = require('express');
const { createAuthHelpers } = require('../middleware/auth');

function createProjectsRouter(db, realtime) {
  const router = express.Router();
  const { requireAuth } = createAuthHelpers(db);

  const listProjectsStmt = db.prepare(`
    SELECT
      p.*,
      pm.role AS my_role,
      (SELECT COUNT(*) FROM project_members pm2 WHERE pm2.project_id = p.id) AS members_count,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS tasks_count,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_count
    FROM projects p
    JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = ?
    ORDER BY p.id DESC
  `);
  const findProjectStmt = db.prepare('SELECT * FROM projects WHERE id = ?');
  const findMemberStmt = db.prepare(
    'SELECT role FROM project_members WHERE project_id = ? AND user_id = ?'
  );
  const insertProjectStmt = db.prepare(
    'INSERT INTO projects (name, description, owner_id) VALUES (?, ?, ?)'
  );
  const insertMemberStmt = db.prepare(
    'INSERT OR IGNORE INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)'
  );
  const listMembersStmt = db.prepare(`
    SELECT u.id, u.name, u.email, u.avatar_color, pm.role, pm.joined_at
    FROM project_members pm
    JOIN users u ON u.id = pm.user_id
    WHERE pm.project_id = ?
    ORDER BY CASE WHEN pm.role = 'owner' THEN 0 ELSE 1 END, u.name ASC
  `);
  const listTasksStmt = db.prepare(`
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
    WHERE t.project_id = ?
    ORDER BY t.id DESC
  `);
  const findUserByIdStmt = db.prepare('SELECT id, name, email, avatar_color FROM users WHERE id = ?');
  const findUserByEmailStmt = db.prepare(
    'SELECT id, name, email, avatar_color FROM users WHERE email = ?'
  );
  const deleteProjectStmt = db.prepare('DELETE FROM projects WHERE id = ?');

  router.use(requireAuth);

  router.get('/', (req, res) => {
    const projects = listProjectsStmt.all(req.user.id);
    return res.json({ projects });
  });

  router.post('/', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const memberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];

    if (name.length < 2) {
      return res.status(400).json({ error: 'Project name must be at least 2 characters' });
    }

    db.exec('BEGIN');
    let projectId;
    try {
      const result = insertProjectStmt.run(name, description, req.user.id);
      projectId = Number(result.lastInsertRowid);
      insertMemberStmt.run(projectId, req.user.id, 'owner');

      for (const rawId of memberIds) {
        const uid = Number(rawId);
        if (Number.isInteger(uid) && uid > 0 && uid !== req.user.id && findUserByIdStmt.get(uid)) {
          const added = insertMemberStmt.run(projectId, uid, 'member');
          if (added.changes > 0) {
            realtime.notifyUser({
              userId: uid,
              projectId,
              type: 'project_invite',
              message: `${req.user.name} added you to "${name}"`,
            });
          }
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const project = findProjectStmt.get(projectId);
    return res.status(201).json({
      project,
      members: listMembersStmt.all(projectId),
      tasks: [],
    });
  });

  router.get('/:id', (req, res) => {
    const projectId = Number(req.params.id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const project = findProjectStmt.get(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const membership = findMemberStmt.get(projectId, req.user.id);
    if (!membership) {
      return res.status(403).json({ error: 'You are not a member of this project' });
    }

    return res.json({
      project: { ...project, my_role: membership.role },
      members: listMembersStmt.all(projectId),
      tasks: listTasksStmt.all(projectId),
    });
  });

  router.post('/:id/members', (req, res) => {
    const projectId = Number(req.params.id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const project = findProjectStmt.get(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    if (!findMemberStmt.get(projectId, req.user.id)) {
      return res.status(403).json({ error: 'You are not a member of this project' });
    }

    let targetUser = null;
    if (req.body?.userId) {
      targetUser = findUserByIdStmt.get(Number(req.body.userId));
    } else if (typeof req.body?.email === 'string') {
      targetUser = findUserByEmailStmt.get(req.body.email.trim().toLowerCase());
    }

    if (!targetUser) {
      return res.status(404).json({ error: 'User not found with that email or ID' });
    }

    const inserted = insertMemberStmt.run(projectId, targetUser.id, 'member');
    if (inserted.changes === 0) {
      return res.status(409).json({ error: `${targetUser.name} is already in this project` });
    }

    realtime.notifyUser({
      userId: targetUser.id,
      projectId,
      type: 'project_invite',
      message: `${req.user.name} added you to "${project.name}"`,
    });
    realtime.broadcastToProject(projectId, 'member:added', { user: targetUser });

    return res.status(201).json({ members: listMembersStmt.all(projectId) });
  });

  router.delete('/:id', (req, res) => {
    const projectId = Number(req.params.id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({ error: 'Invalid project ID' });
    }
    const project = findProjectStmt.get(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    if (project.owner_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the project owner can delete this project' });
    }

    deleteProjectStmt.run(projectId);
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createProjectsRouter };
