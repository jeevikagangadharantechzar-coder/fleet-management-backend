import http from 'node:http';
import env from './config/env.js';
import app from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { bootstrapRbac } from './services/role.service.js';
import { startAlertJobs } from './services/alerts.service.js';
import { migrateLegacyReceipts } from './services/expense.service.js';
import { backfillPlaceNames } from './services/places.service.js';
import { importFilesFromDisk } from './services/fileStore.service.js';
import { initRealtime } from './realtime/socket.js';

async function start() {
  await connectDB();
  // Sync the permission catalog and system roles, then load the role cache.
  await bootstrapRbac();
  // Older expenses had one `receipt`; move it into the multi-file `attachments` list.
  await migrateLegacyReceipts().catch((err) => console.error('Receipt migration failed:', err.message));
  // Uploaded files live in MongoDB: copy in any still sitting in old storage folders on disk.
  await importFilesFromDisk().catch((err) => console.error('File import failed:', err.message));
  // Background: place names for GPS points saved before they existed (doesn't delay start-up)
  backfillPlaceNames().catch((err) => console.error('Place-name backfill failed:', err.message));
  // Licence / document expiry alerts (every 6 h)
  startAlertJobs();

  // Plain http server so Socket.IO (real-time notifications) shares the API port.
  const server = http.createServer(app);
  initRealtime(server);

  

  server.on('error', async (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `\nPort ${env.port} is already in use — another backend instance is probably running.\n` +
          `Stop it (close its terminal / Ctrl+C) or change PORT in backend/.env, then save a file to restart.\n`,
      );
    } else {
      console.error('Server error:', err);
    }
    await disconnectDB();
    process.exit(1);
  });

  server.listen(env.port, () => {
    console.log(`API running at http://localhost:${env.port}/api (${env.nodeEnv})`);
  });

  const shutdown = (signal) => {
    console.log(`${signal} received, shutting down...`);
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (err) => {
    console.error('Unhandled rejection:', err);
  });
}

start();
