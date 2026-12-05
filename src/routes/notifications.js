const express = require('express');
const { createAuthHelpers } = require('../middleware/auth');

function createNotificationsRouter(db) {
  const router = express.Router();
  const { requireAuth } = createAuthHelpers(db);

  const listStmt = db.prepare(`
    SELECT * FROM notifications
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT 30
  `);
  const markAllStmt = db.prepare(
    'UPDATE notifications SET is_read = 1 WHERE user_id = ?'
  );
  const markOneStmt = db.prepare(
    'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?'
  );

  router.use(requireAuth);

  router.get('/', (req, res) => {
    const notifications = listStmt.all(req.user.id);
    const unread_count = notifications.filter((n) => n.is_read === 0).length;
    return res.json({ notifications, unread_count });
  });

  router.post('/read-all', (req, res) => {
    markAllStmt.run(req.user.id);
    return res.json({ ok: true });
  });

  router.patch('/:id/read', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid notification ID' });
    }
    markOneStmt.run(id, req.user.id);
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createNotificationsRouter };
