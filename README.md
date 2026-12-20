# CodeAlpha Full Stack Task 3 — Project Management Tool (`StrideBoard`)

A collaborative Trello/Asana-inspired project management tool built with **HTML, CSS, JavaScript**, **Express.js (Node.js)**, **SQLite** (`node:sqlite`), and **WebSockets** (`ws`).

## Features

- **User Authentication**: Sign up / sign in with `bcryptjs` password hashing and JWT `httpOnly` cookies.
- **Group Projects & Team Members**: Create group projects, invite teammates, and switch between project boards.
- **Kanban Task Boards & Cards**: Organize tasks across `To Do`, `In Progress`, `In Review`, and `Done` columns with drag-and-drop movement, priority badges, due dates, search, and assignee filtering.
- **Task Assignment & Comments**: Assign tasks to project members and collaborate in real-time task comment threads.
- **Real-Time Updates & Notifications (Bonus)**: Powered by WebSockets (`/ws`) — board changes, assignments, and comments broadcast live to project members alongside persistent notification alerts.

## Demo Credentials

Seeded demo accounts share the password `password123`:
- `elena@strideboard.app`
- `marcus@strideboard.app`
- `noah@strideboard.app`

## Getting Started

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Start the server**
   ```bash
   npm start
   ```
   Open `http://localhost:3002`.

3. **Run tests**
   ```bash
   npm test
   ```
---

## Author & Portfolio

Built by **Bright Bentum Eshun (DEV CYPHER)** — explore more projects and technical writing at **[https://phantom-cypher.github.io/](https://phantom-cypher.github.io/)**.