import http from 'node:http';
import { loadEnvFile, getConfig } from './env.js';
import { createDatabase } from './db.js';
import { createSocketServer } from './socket.js';
import { createApp } from './app.js';

loadEnvFile();
const config = getConfig();
const db = createDatabase(config.dbPath);

const httpServer = http.createServer();
const io = createSocketServer(httpServer, config);
const app = createApp({ db, config, io });

httpServer.on('request', app);

httpServer.listen(config.port, () => {
  console.log(`Server listening on http://localhost:${config.port}`);
});
