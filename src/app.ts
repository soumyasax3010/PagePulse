import { fileURLToPath } from 'node:url';

import express, { type Express } from 'express';

import { env } from './config/env.js';
import { requestLoggingMiddleware } from './middleware/request-logging.middleware.js';
import { auditRouter } from './routes/audit.route.js';
import { featuresRouter } from './routes/features.route.js';
import { healthRouter } from './routes/health.route.js';
import { monitorRouter } from './routes/monitor.route.js';

const publicDirectory = fileURLToPath(new URL('../public', import.meta.url));

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');

  if (env.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }

  app.use(requestLoggingMiddleware);
  app.use(express.json());
  app.use('/health', healthRouter);
  app.use('/features', featuresRouter);
  app.use('/audit', auditRouter);

  if (env.savedMonitorsEnabled) {
    app.use('/monitors', monitorRouter);
  }

  app.get('/demo', (_request, response) => {
    response.sendFile('demo.html', { root: publicDirectory });
  });
  app.use(express.static(publicDirectory));

  return app;
}

export const app = createApp();
