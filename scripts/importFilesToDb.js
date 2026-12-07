/*
 * Copies uploaded files still on disk (storage/ and LEGACY_STORAGE_DIRS) into MongoDB.
 * The server does this at start-up too; run it by hand with: node scripts/importFilesToDb.js
 */
import { connectDB, disconnectDB } from '../config/db.js';
import { importFilesFromDisk } from '../services/fileStore.service.js';

await connectDB();
await importFilesFromDisk();
await disconnectDB();
