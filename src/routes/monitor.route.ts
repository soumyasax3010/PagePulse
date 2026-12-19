import { Router } from 'express';

import {
  listMonitorsController,
  recordDemoCheckController,
  removeMonitorController,
  saveMonitorController,
} from '../controllers/monitor.controller.js';
import { env } from '../config/env.js';

export const monitorRouter = Router();

monitorRouter.get('/', listMonitorsController);
monitorRouter.post('/', saveMonitorController);
monitorRouter.delete('/:id', removeMonitorController);

if (env.nodeEnv === 'development') {
  monitorRouter.post('/:id/demo-check', recordDemoCheckController);
}
