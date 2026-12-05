const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocket } = require('ws');
const { createApp } = require('../src/app');

async function startTestServer() {
  const { app, db, realtime } = createApp({ dbPath: ':memory:' });
  const server = http.createServer(app);
  realtime.attachServer(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    db,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
  };
}

function extractCookie(res) {
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const raw = setCookie.find((c) => c.startsWith('pm_token='));
  return raw ? raw.split(';')[0] : '';
}

test('group projects, membership enforcement, task assignment, comments, and notifications', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    // Login as Elena
    const elenaLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'elena@strideboard.app', password: 'password123' }),
    });
    assert.equal(elenaLogin.status, 200);
    const elenaCookie = extractCookie(elenaLogin);

    // Register a new user Sora (not a member of seeded projects)
    const soraReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sora Takahashi',
        email: 'sora@strideboard.app',
        password: 'password123',
      }),
    });
    assert.equal(soraReg.status, 201);
    const soraCookie = extractCookie(soraReg);
    const soraUser = (await soraReg.json()).user;

    // Sora initially has 0 projects and cannot access Elena's project #1
    const soraProjects = await (
      await fetch(`${baseUrl}/api/projects`, { headers: { Cookie: soraCookie } })
    ).json();
    assert.equal(soraProjects.projects.length, 0);

    const forbiddenProj = await fetch(`${baseUrl}/api/projects/1`, {
      headers: { Cookie: soraCookie },
    });
    assert.equal(forbiddenProj.status, 403);

    // Elena creates a new group project inviting Sora
    const createProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: elenaCookie },
      body: JSON.stringify({
        name: 'Launch Campaign',
        description: 'Coordinate press kit and landing page.',
        memberIds: [soraUser.id],
      }),
    });
    assert.equal(createProjRes.status, 201);
    const createdProj = (await createProjRes.json()).project;

    // Sora received a project_invite notification
    const soraNotifs1 = await (
      await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: soraCookie } })
    ).json();
    assert.equal(soraNotifs1.unread_count, 1);
    assert.equal(soraNotifs1.notifications[0].type, 'project_invite');

    // Elena creates a task assigned to Sora
    const createTaskRes = await fetch(
      `${baseUrl}/api/projects/${createdProj.id}/tasks`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: elenaCookie },
        body: JSON.stringify({
          title: 'Finalize press release',
          description: 'Review quotes and publish.',
          status: 'todo',
          priority: 'high',
          assigneeId: soraUser.id,
          dueDate: '2026-12-20',
        }),
      }
    );
    assert.equal(createTaskRes.status, 201);
    const task = (await createTaskRes.json()).task;
    assert.equal(task.assignee_id, soraUser.id);

    // Sora moves task to in_progress and adds a comment
    const moveRes = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: soraCookie },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(moveRes.status, 200);
    assert.equal((await moveRes.json()).task.status, 'in_progress');

    const commentRes = await fetch(`${baseUrl}/api/tasks/${task.id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: soraCookie },
      body: JSON.stringify({ content: 'Draft is ready for review!' }),
    });
    assert.equal(commentRes.status, 201);

    // Elena received task_comment notification
    const elenaNotifs = await (
      await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: elenaCookie } })
    ).json();
    assert.ok(elenaNotifs.notifications.some((n) => n.type === 'task_comment'));

    // Mark Sora's notifications read
    await fetch(`${baseUrl}/api/notifications/read-all`, {
      method: 'POST',
      headers: { Cookie: soraCookie },
    });
    const soraNotifsAfter = await (
      await fetch(`${baseUrl}/api/notifications`, { headers: { Cookie: soraCookie } })
    ).json();
    assert.equal(soraNotifsAfter.unread_count, 0);
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('real-time WebSocket broadcasts project updates and notifications', async () => {
  const { server, db, baseUrl, wsUrl } = await startTestServer();
  let wsMarcus = null;
  try {
    const elenaCookie = extractCookie(
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'elena@strideboard.app', password: 'password123' }),
      })
    );
    const marcusLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'marcus@strideboard.app', password: 'password123' }),
    });
    const marcusCookie = extractCookie(marcusLogin);
    const marcusUser = (await marcusLogin.json()).user;

    const receivedEvents = [];
    wsMarcus = new WebSocket(wsUrl, { headers: { Cookie: marcusCookie } });

    await new Promise((resolve, reject) => {
      wsMarcus.once('error', reject);
      wsMarcus.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        receivedEvents.push(msg);
        if (msg.type === 'connected') {
          wsMarcus.send(JSON.stringify({ type: 'subscribe', projectId: 1 }));
        } else if (msg.type === 'subscribed') {
          resolve();
        }
      });
    });

    // Elena creates a task on project #1 assigned to Marcus
    const taskRes = await fetch(`${baseUrl}/api/projects/1/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: elenaCookie },
      body: JSON.stringify({
        title: 'Realtime WebSocket Check',
        priority: 'high',
        assigneeId: marcusUser.id,
      }),
    });
    assert.equal(taskRes.status, 201);

    await new Promise((resolve) => setTimeout(resolve, 100));

    assert.ok(
      receivedEvents.some((e) => e.type === 'notification:new'),
      'Expected Marcus to receive real-time notification'
    );
    assert.ok(
      receivedEvents.some(
        (e) => e.type === 'project:updated' && e.event === 'task:created'
      ),
      'Expected Marcus to receive real-time project task:created broadcast'
    );
  } finally {
    if (wsMarcus) wsMarcus.close();
    await new Promise((r) => server.close(r));
    db.close();
  }
});

test('static frontend HTML pages load cleanly', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    for (const page of ['/', '/auth.html']) {
      const res = await fetch(`${baseUrl}${page}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('StrideBoard'));
    }
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
  }
});
