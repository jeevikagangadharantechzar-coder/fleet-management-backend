import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import env from './config/env.js';
import routes from './routes/index.js';
import { sanitizeRequest } from './middleware/sanitize.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { announceChanges } from './realtime/socket.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: env.clientUrls, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
// Live API data must never come from a cache: no ETags (so no "304 Not Modified")
// and no-store on every /api response.
app.set('etag', false);
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Express 5 leaves req.body undefined when a request has no body; handlers expect an object.
app.use((req, _res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});
app.use(sanitizeRequest);
if (!env.isProduction) app.use(morgan('dev'));

// Uploaded files (vehicle images, receipts, documents) are served from here in later phases.
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.use('/api', announceChanges, routes); // live 'data:changed' events over WebSocket

app.use(notFound);
app.use(errorHandler);

export default app;
