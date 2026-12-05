const path = require('node:path');
const express = require('express');
const cookieParser = require('cookie-parser');
const { initDatabase } = require('./db');
const { createRealtimeHub } = require('./realtime');
const { createAuthRouter } = require('./routes/auth');
const { createProjectsRouter } = require('./routes/projects');
const { createTasksRouter } = require('./routes/tasks');
const { createNotificationsRouter } = require('./routes/notifications');

function createApp(options = {}) {
  const db = initDatabase(options.dbPath);
  const realtime = createRealtimeHub(db);
  const app = express();

  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/projects', createProjectsRouter(db, realtime));
  app.use('/api', createTasksRouter(db, realtime));
  app.use('/api/notifications', createNotificationsRouter(db));

  const publicDir = path.join(__dirname, '..', 'public');
  app.use(express.static(publicDir));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, db, realtime };
}

module.exports = { createApp };
