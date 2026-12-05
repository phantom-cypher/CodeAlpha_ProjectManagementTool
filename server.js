const http = require('node:http');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3002;
const { app, realtime } = createApp();

const server = http.createServer(app);
realtime.attachServer(server);

server.listen(PORT, () => {
  console.log(`StrideBoard PM Tool running at http://localhost:${PORT}`);
});
