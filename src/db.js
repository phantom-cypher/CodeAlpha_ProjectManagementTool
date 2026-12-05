const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const AVATAR_COLORS = [
  '#4F46E5',
  '#0D9488',
  '#D97706',
  '#DB2777',
  '#2563EB',
  '#059669',
];

function pickAvatarColor(seed = '') {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function seedInitialData(db) {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount > 0) return;

  const passwordHash = bcrypt.hashSync('password123', 8);

  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, avatar_color)
    VALUES (?, ?, ?, ?)
  `);
  const insertProject = db.prepare(`
    INSERT INTO projects (name, description, owner_id)
    VALUES (?, ?, ?)
  `);
  const insertMember = db.prepare(`
    INSERT INTO project_members (project_id, user_id, role)
    VALUES (?, ?, ?)
  `);
  const insertTask = db.prepare(`
    INSERT INTO tasks (project_id, title, description, status, priority, assignee_id, created_by, due_date, position)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertComment = db.prepare(`
    INSERT INTO task_comments (task_id, user_id, content)
    VALUES (?, ?, ?)
  `);
  const insertNotification = db.prepare(`
    INSERT INTO notifications (user_id, project_id, task_id, type, message, is_read)
    VALUES (?, ?, ?, ?, ?, 0)
  `);

  db.exec('BEGIN');
  try {
    const elenaId = Number(
      insertUser.run('Elena Vance', 'elena@strideboard.app', passwordHash, '#4F46E5')
        .lastInsertRowid
    );
    const marcusId = Number(
      insertUser.run('Marcus Chen', 'marcus@strideboard.app', passwordHash, '#0D9488')
        .lastInsertRowid
    );
    const noahId = Number(
      insertUser.run('Noah Alvarez', 'noah@strideboard.app', passwordHash, '#D97706')
        .lastInsertRowid
    );

    const webProjectId = Number(
      insertProject.run(
        'Website Redesign Q1',
        'Refresh the marketing site, component library, and customer onboarding flow.',
        elenaId
      ).lastInsertRowid
    );
    insertMember.run(webProjectId, elenaId, 'owner');
    insertMember.run(webProjectId, marcusId, 'member');
    insertMember.run(webProjectId, noahId, 'member');

    const apiProjectId = Number(
      insertProject.run(
        'Mobile Checkout API',
        'Backend endpoints, webhook retries, and telemetry dashboard for v2 payments.',
        marcusId
      ).lastInsertRowid
    );
    insertMember.run(apiProjectId, marcusId, 'owner');
    insertMember.run(apiProjectId, elenaId, 'member');

    const t1 = Number(
      insertTask.run(
        webProjectId,
        'Audit typography & spacing tokens',
        'Consolidate heading scale and card padding across desktop and mobile breakpoints.',
        'done',
        'medium',
        elenaId,
        elenaId,
        '2026-12-08',
        0
      ).lastInsertRowid
    );
    const t2 = Number(
      insertTask.run(
        webProjectId,
        'Build interactive pricing toggle',
        'Add monthly/annual billing switch with accessible keyboard controls.',
        'in_progress',
        'high',
        marcusId,
        elenaId,
        '2026-12-12',
        0
      ).lastInsertRowid
    );
    const t3 = Number(
      insertTask.run(
        webProjectId,
        'Write onboarding hero copy',
        'Draft 3 headline variations and align CTA wording with product marketing.',
        'review',
        'medium',
        noahId,
        elenaId,
        '2026-12-10',
        0
      ).lastInsertRowid
    );
    const t4 = Number(
      insertTask.run(
        webProjectId,
        'Configure Lighthouse CI checks',
        'Fail PRs if performance or accessibility scores drop below 95.',
        'todo',
        'low',
        marcusId,
        noahId,
        '2026-12-18',
        0
      ).lastInsertRowid
    );

    insertTask.run(
      apiProjectId,
      'Idempotency key middleware',
      'Ensure duplicate payment POST requests return cached 201 responses safely.',
      'in_progress',
      'high',
      marcusId,
      marcusId,
      '2026-12-14',
      0
    );
    insertTask.run(
      apiProjectId,
      'Webhook retry backoff worker',
      'Exponential backoff for failed merchant webhook deliveries up to 5 attempts.',
      'todo',
      'high',
      elenaId,
      marcusId,
      '2026-12-16',
      0
    );

    insertComment.run(
      t2,
      elenaId,
      'Make sure the annual savings badge updates cleanly for screen readers too.'
    );
    insertComment.run(
      t2,
      marcusId,
      'Good call — wiring `aria-live="polite"` on the price summary now.'
    );
    insertComment.run(
      t3,
      noahId,
      'Uploaded the three headline options; ready for final sign-off.'
    );

    insertNotification.run(
      elenaId,
      webProjectId,
      t2,
      'task_comment',
      'Marcus Chen commented on "Build interactive pricing toggle"'
    );
    insertNotification.run(
      elenaId,
      apiProjectId,
      null,
      'project_invite',
      'Marcus Chen added you to "Mobile Checkout API"'
    );

    // Unused variable suppression not needed; t1, t4 kept for clarity
    void t1;
    void t4;

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Initialize SQLite database for StrideBoard Project Management Tool.
 * @param {string} [dbPath]
 * @returns {DatabaseSync}
 */
function initDatabase(dbPath) {
  const resolvedPath =
    dbPath || process.env.DB_PATH || path.join(__dirname, '..', 'data', 'pm.db');

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#4F46E5',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      owner_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_members (
      project_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (project_id, user_id),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
      assignee_id INTEGER,
      created_by INTEGER NOT NULL,
      due_date TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      project_id INTEGER,
      task_id INTEGER,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
  `);

  seedInitialData(db);
  return db;
}

module.exports = { initDatabase, pickAvatarColor };
