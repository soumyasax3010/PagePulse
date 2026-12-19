import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/logger.service.js', () => {
  const requestIds = new WeakMap<object, string>();

  return {
    setRequestId: (requestObject: object, requestId: string) => {
      requestIds.set(requestObject, requestId);
    },
    getRequestId: (requestObject: object) => requestIds.get(requestObject) ?? 'unknown',
    logHttpRequest: vi.fn(),
    logAuditSuccess: vi.fn(),
    logAuditFailure: vi.fn(),
  };
});

async function loadApp() {
  const { app } = await import('../../src/app.js');

  return app;
}

describe('saved monitor API', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('SAVED_MONITORS_ENABLED', 'true');
    vi.stubEnv('MONITOR_DATABASE_PATH', ':memory:');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('saves and lists a normalized monitor without making an outbound request', async () => {
    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);

    const app = await loadApp();
    const saveResponse = await request(app).post('/monitors').send({
      url: 'HTTPS://Example.COM:443/status#details',
      intervalMinutes: 5,
    });

    expect(saveResponse.status).toBe(201);
    expect(saveResponse.body).toMatchObject({
      success: true,
      data: {
        id: 1,
        url: 'https://example.com/status',
        intervalMinutes: 5,
      },
    });
    expect(saveResponse.body.data.createdAt).toEqual(expect.any(String));

    const listResponse = await request(app).get('/monitors');

    expect(listResponse.status).toBe(200);
    expect(listResponse.body).toEqual({
      success: true,
      data: [saveResponse.body.data],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('removes a saved monitor', async () => {
    const app = await loadApp();
    const saveResponse = await request(app).post('/monitors').send({
      url: 'https://example.com',
      intervalMinutes: 1,
    });
    const monitorId = saveResponse.body.data.id as number;

    const removeResponse = await request(app).delete(`/monitors/${monitorId}`);

    expect(removeResponse.status).toBe(200);
    expect(removeResponse.body).toEqual({
      success: true,
      data: { id: monitorId },
    });

    const listResponse = await request(app).get('/monitors');

    expect(listResponse.body).toEqual({
      success: true,
      data: [],
    });
  });

  it.each([
    [
      { url: 'not-a-url', intervalMinutes: 5 },
      'INVALID_URL',
      '"url" must be a valid absolute HTTP or HTTPS URL.',
    ],
    [
      { url: 'https://example.com', intervalMinutes: 10 },
      'INVALID_INTERVAL',
      '"intervalMinutes" must be one of: 1, 5, or 15.',
    ],
  ])('rejects invalid monitor input %#', async (body, code, message) => {
    const app = await loadApp();
    const response = await request(app).post('/monitors').send(body);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      success: false,
      error: { code, message },
    });
  });

  it('rejects a URL that is already saved after normalization', async () => {
    const app = await loadApp();

    await request(app).post('/monitors').send({
      url: 'https://example.com#first',
      intervalMinutes: 5,
    });
    const duplicateResponse = await request(app).post('/monitors').send({
      url: 'HTTPS://EXAMPLE.COM:443/#second',
      intervalMinutes: 15,
    });

    expect(duplicateResponse.status).toBe(409);
    expect(duplicateResponse.body).toEqual({
      success: false,
      error: {
        code: 'MONITOR_ALREADY_EXISTS',
        message: 'This URL is already saved as a monitor.',
      },
    });
  });

  it('returns a clear error when a monitor cannot be found', async () => {
    const app = await loadApp();
    const response = await request(app).delete('/monitors/999');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      error: {
        code: 'MONITOR_NOT_FOUND',
        message: 'Saved monitor not found.',
      },
    });
  });

  it('serves the public demo and keeps monitor management disabled by default in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SAVED_MONITORS_ENABLED', undefined);

    const app = await loadApp();
    const homepage = await request(app).get('/').expect(200);
    const demo = await request(app).get('/demo').expect(200);
    const featuresResponse = await request(app).get('/features');
    const monitorsResponse = await request(app).get('/monitors');

    expect(homepage.text).toContain('href="/demo"');
    expect(demo.text).toContain('Interactive demo · Simulated results');
    expect(featuresResponse.body).toEqual({
      savedMonitors: false,
      incidentDemo: false,
    });
    expect(monitorsResponse.status).toBe(404);
  });

  it('records synthetic results only for the reserved demo monitor in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const app = await loadApp();
    const features = await request(app).get('/features');
    const demo = await request(app).post('/monitors').send({
      url: features.body.incidentDemoUrl,
      intervalMinutes: 1,
    });
    const regular = await request(app).post('/monitors').send({
      url: 'https://example.com/',
      intervalMinutes: 1,
    });
    expect(demo.status).toBe(201);
    expect(regular.status).toBe(201);
    const demoPath = `/monitors/${demo.body.data.id}/demo-check`;
    await request(app)
      .post(`/monitors/${regular.body.data.id}/demo-check`)
      .send({ outcome: 'unhealthy' })
      .expect(404);

    const { getMonitorStore } = await import('../../src/services/monitor.service.js');
    expect(
      getMonitorStore()
        .listDue(Date.now())
        .map(({ id }) => id),
    ).toEqual([regular.body.data.id]);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await request(app).post(demoPath).send({ outcome: 'unhealthy' }).expect(201);
    }
    const opened = await request(app).get('/monitors').expect(200);
    expect(opened.body.data[0].openIncident).toMatchObject({ resolvedAt: null });
    const recovered = await request(app).post(demoPath).send({ outcome: 'healthy' }).expect(201);
    expect(recovered.body.data).toMatchObject({
      openIncident: null,
      recentIncidents: [{ resolvedAt: expect.any(String), durationMs: expect.any(Number) }],
    });
  });

  it('keeps the demo unavailable in production even with Saved Monitors enabled', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const app = await loadApp();
    const features = await request(app).get('/features').expect(200);
    expect(features.body).toEqual({ savedMonitors: true, incidentDemo: false });
    await request(app).post('/monitors/1/demo-check').send({ outcome: 'unhealthy' }).expect(404);
  });
});
