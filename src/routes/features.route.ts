import { Router } from 'express';

import { env } from '../config/env.js';
import { incidentDemoUrl } from '../services/monitor.service.js';

export const featuresRouter = Router();

featuresRouter.get('/', (_request, response) => {
  response.status(200).json({
    savedMonitors: env.savedMonitorsEnabled,
    incidentDemo: env.savedMonitorsEnabled && env.nodeEnv === 'development',
    ...(env.savedMonitorsEnabled && env.nodeEnv === 'development' ? { incidentDemoUrl } : {}),
  });
});
