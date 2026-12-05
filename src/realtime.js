const { WebSocketServer } = require('ws');
const { createAuthHelpers } = require('./middleware/auth');

/**
 * Real-time WebSocket hub for project board updates and user notifications.
 * @param {import('node:sqlite').DatabaseSync} db
 */
function createRealtimeHub(db) {
  const { resolveUserFromRequest } = createAuthHelpers(db);
  const checkMemberStmt = db.prepare(
    'SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?'
  );
  const insertNotificationStmt = db.prepare(`
    INSERT INTO notifications (user_id, project_id, task_id, type, message, is_read)
    VALUES (?, ?, ?, ?, ?, 0)
  `);
  const findNotificationStmt = db.prepare('SELECT * FROM notifications WHERE id = ?');

  /** @type {Set<import('ws').WebSocket & { userId?: number, projectId?: number | null }>} */
  const clients = new Set();

  function safeSend(ws, data) {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(data));
    }
  }

  function attachServer(httpServer) {
    const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

    wss.on('connection', (ws, req) => {
      const user = resolveUserFromRequest(req);
      if (!user) {
        ws.close(4001, 'Unauthorized');
        return;
      }

      ws.userId = user.id;
      ws.projectId = null;
      clients.add(ws);

      safeSend(ws, { type: 'connected', userId: user.id });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg?.type === 'subscribe') {
            const projectId = Number(msg.projectId);
            if (
              Number.isInteger(projectId) &&
              projectId > 0 &&
              checkMemberStmt.get(projectId, ws.userId)
            ) {
              ws.projectId = projectId;
              safeSend(ws, { type: 'subscribed', projectId });
            }
          }
        } catch {
          // Ignore malformed client messages
        }
      });

      ws.on('close', () => {
        clients.delete(ws);
      });
    });

    return wss;
  }

  function broadcastToProject(projectId, event, payload = {}) {
    for (const ws of clients) {
      if (ws.projectId === Number(projectId)) {
        safeSend(ws, {
          type: 'project:updated',
          projectId: Number(projectId),
          event,
          payload,
        });
      }
    }
  }

  function notifyUser({ userId, projectId = null, taskId = null, type, message }) {
    if (!userId) return null;
    const result = insertNotificationStmt.run(userId, projectId, taskId, type, message);
    const notification = findNotificationStmt.get(Number(result.lastInsertRowid));

    for (const ws of clients) {
      if (ws.userId === Number(userId)) {
        safeSend(ws, { type: 'notification:new', notification });
      }
    }
    return notification;
  }

  return {
    attachServer,
    broadcastToProject,
    notifyUser,
  };
}

module.exports = { createRealtimeHub };
