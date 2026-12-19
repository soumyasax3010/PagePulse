# PagePulse

PagePulse is a website health auditing project. Run an on-demand audit to see how a public
website responds and inspect its HTTPS usage, response time, metadata, `robots.txt`, and sitemap.
Save a monitor to run scheduled health checks every 1, 5, or 15 minutes while PagePulse is running.
SQLite keeps check history and incidents across restarts, and the browser shows the latest result
and up to five recent checks. Three consecutive failed checks open an incident, and the next
healthy check records its recovery time and duration.

PagePulse uses Node.js, TypeScript, Express, and SQLite, with a browser UI built in HTML,
CSS, and JavaScript. Cheerio parses audit pages, Pino handles logging, and Vitest and
Supertest cover the services and HTTP API.

---

| Resource | Link |
|----------|------|
| Live website audit | [pagepulse-b1ab.onrender.com](https://pagepulse-b1ab.onrender.com) |
| Interactive monitoring demo | [pagepulse-b1ab.onrender.com/demo](https://pagepulse-b1ab.onrender.com/demo) |
| GitHub Repository | [soumyasax3010/PagePulse](https://github.com/soumyasax3010/PagePulse) |

The interactive demo simulates check results and incident recovery in your browser. Follow the
[local demo](#local-demo) to run scheduled HTTP checks and see history stored in SQLite.

## Features

### Website Auditing

- [x] Website availability
- [x] HTTPS detection
- [x] Response time measurement
- [x] Page title extraction
- [x] Meta description extraction
- [x] Canonical URL detection
- [x] `robots.txt` detection
- [x] `sitemap.xml` detection

### Reliability and Operations

- [x] Smart caching
- [x] Cache age reporting
- [x] Graceful handling of restricted websites
- [x] Production logging
- [x] Rate limiting
- [x] Automated testing
- [x] Continuous integration
- [x] Locally saved monitor configurations
- [x] Scheduled local health checks
- [x] Persistent check history in SQLite with the five most recent checks shown per monitor
- [x] Incident tracking with opening time, recovery time, and duration

---

## Screenshots

### Homepage

<p align="center">
  <img src="assets/hero.png" alt="Homepage" width="900">
</p>

---

### Healthy Website Report

<p align="center">
  <img src="assets/youtube-healthy-report.png" alt="Healthy Website Report" width="900">
</p>

---

### Metadata & Discovery

<p align="center">
  <img src="assets/youtube-extra.png" alt="Metadata & Discovery" width="900">
</p>

---

### Restricted Website Handling

<p align="center">
  <img src="assets/restricted-report.png" alt="Restricted Website Report" width="900">
</p>

---

### Another Healthy Website Example

<p align="center">
  <img src="assets/internshala-report.png" alt="Internshala Website Report" width="900">
</p>

---

### Discovery & Cache Information

<p align="center">
  <img src="assets/internshala-extra.png" alt="Internshala Details" width="900">
</p>


## Architecture

<p align="center">
  <img src="assets/architecture.png" alt="PagePulse Architecture" width="900">
</p>

Requests flow through Express middleware for logging and rate limiting before reaching the audit controller. Cached results are returned immediately when available. Otherwise, the audit service fetches the target website, extracts metadata, checks discovery files, updates the cache, and returns a structured audit response.

See [docs/architecture.md](docs/architecture.md) for the complete request flow and [docs/task-b.md](docs/task-b.md) for design trade-offs and scalability notes.

---

## API

| Method | Endpoint  | Description                                        |
| ------ | --------- | -------------------------------------------------- |
| `GET`  | `/health` | Reports whether the service is accepting requests. |
| `POST` | `/audit`  | Audits an absolute HTTP or HTTPS URL.              |

### Audit a URL

```bash
curl --request POST http://localhost:3000/audit \
  --header 'Content-Type: application/json' \
  --data '{"url":"https://example.com"}'
```

### Example Response

```json
{
  "success": true,
  "data": {
    "url": "https://example.com",
    "finalUrl": "https://example.com/",
    "status": 200,
    "responseTime": 123,
    "title": "Example Domain",
    "isHttps": true,
    "metaDescription": null,
    "canonicalUrl": null,
    "robotsTxtExists": false,
    "sitemapExists": false
  },
  "cacheHit": false,
  "cacheAgeSeconds": 0
}
```

An upstream non-2xx response is still a completed audit when the HTTP exchange succeeds. Application failures use structured errors:

| Status | Code                  | Meaning                                                                |
| -----: | --------------------- | ---------------------------------------------------------------------- |
|  `400` | `INVALID_URL`         | The value is not an absolute HTTP or HTTPS URL.                        |
|  `429` | `RATE_LIMIT_EXCEEDED` | The PagePulse client-IP limit was exceeded.                            |
|  `502` | `FETCH_FAILED`        | The target could not be reached or its response could not be consumed. |

---

## Tech Stack

| Category               | Technology                |
| ---------------------- | ------------------------- |
| Runtime                | Node.js                   |
| API                    | Express                   |
| Language               | TypeScript                |
| Frontend               | HTML, CSS, and JavaScript |
| HTML parsing           | Cheerio                   |
| Local storage          | SQLite via `node:sqlite`  |
| Logging                | Pino                      |
| Testing                | Vitest and Supertest      |
| Continuous integration | GitHub Actions            |
| Deployment             | Render                    |

---

## Running Locally

### Prerequisites

- Node.js 22.19 or newer within the 22.x series, or Node.js 24.x
- npm

From the project root, install the locked dependencies and start the development server.

```bash
npm ci
npm run dev
```

Open `http://localhost:3000`. For custom settings, copy `.env.example` to `.env` if you
do not already have one. The walkthrough uses the default development configuration. If
you already have a custom configuration, use `NODE_ENV=development` and leave Saved Monitors
enabled.

### Local demo

1. In **Saved monitors**, save `https://example.com/` with **Every minute** selected. If it is
   already saved, use the existing monitor. Leave the server running and watch for its first real
   HTTP check under **Recent checks**.
2. Save `https://incident-demo.invalid/` as a separate monitor. If that demo monitor already
   exists, remove it and save it again to start with an empty history.
3. On the demo monitor, click **Simulate failed check** three times, waiting for each result
   before clicking again. The third failure displays **Incident open** and its opening time.
4. Click **Simulate recovery**. The resolved incident displays its opening time, recovery time,
   and recorded duration. **Recent checks** shows the synthetic results.

The incident demo controls are development-only. The reserved demo monitor records clearly
labeled synthetic results and skips scheduled network checks.

### Environment

Configuration is optional and validated at startup.

| Variable                           |                 Default |
| ---------------------------------- | ----------------------: |
| `PORT`                             |                  `3000` |
| `HOST`                             |               `0.0.0.0` |
| `NODE_ENV`                         |           `development` |
| `CACHE_TTL_SECONDS`                |                   `300` |
| `RATE_LIMIT_MAX_REQUESTS`          |                    `30` |
| `RATE_LIMIT_WINDOW_SECONDS`        |                    `60` |
| `OUTBOUND_REQUEST_TIMEOUT_MS`      |                 `10000` |
| `OUTBOUND_RESPONSE_BODY_MAX_BYTES` |               `2097152` |
| `SAVED_MONITORS_ENABLED`           |          Non-production |
| `MONITOR_DATABASE_PATH`            | `data/pagepulse.sqlite` |
| `MONITOR_SCHEDULER_TICK_MS`        |                  `5000` |
| `MONITOR_MAX_CONCURRENT_CHECKS`    |                     `3` |

Saved monitors use a local SQLite file and are enabled automatically in development. They are
disabled by default in production until authentication is added. While the local server is running,
a single-process scheduler performs lightweight public-destination health checks. Only a final
HTTP 2xx response counts as healthy. Check results are saved in SQLite, and the browser displays
up to five per monitor.

Three consecutive failed checks open an incident. The next healthy check closes it
and records the recovery time and duration. Checks from before the incident migration
remain in history. Incident counting starts with new results.

Build and run the production server:

```bash
npm run build
NODE_ENV=production npm start
```

---

## Testing

```bash
npm run lint
npm test
npm run build
```

Use `npm run test:coverage` for a coverage report.

Unit tests cover URL normalization, environment validation, metadata extraction, caching, rate limiting, and SQLite persistence. Integration tests exercise the audit and saved-monitor endpoints without public internet access.

GitHub Actions runs linting, tests, and the TypeScript build on every push and pull request.

---

## Engineering Decisions

- **Caching:** Successful audits are cached by normalized URL with a configurable TTL. Concurrent requests for the same URL share in-progress work; validation and fetch failures are never cached.
- **Timeout handling:** Network timeouts and transport failures use the structured `502 FETCH_FAILED` path, and partial results are not cached.
- **Validation:** Inputs must be non-empty, absolute HTTP or HTTPS URLs before outbound work begins.
- **Structured logging:** Pino emits JSON request and audit logs with request IDs, timing data, outcomes, and sensitive-field redaction.
- **Graceful degradation:** Missing metadata is returned as `null`, and optional discovery checks do not hide the rest of the report.
- **Restricted websites:** Target responses such as `403`, `429`, and `999` remain completed audits. The interface identifies the access restriction instead of presenting an application failure.
- **Monitor safety:** Scheduled checks validate the resolved public IP used for each connection and repeat that policy for every redirect. Private, loopback, link-local, multicast, and reserved destinations are rejected.
- **Local scheduling:** A single-process scheduler prevents overlapping work per monitor, limits global concurrency, and persists each result in SQLite. It runs only when Saved Monitors is enabled.
- **Consistent incident history:** SQLite saves the check result and updates the failure count
  and incident status in one transaction. If any part fails, SQLite rolls back the whole write so
  the check history and incident status stay in sync. Each check carries a unique ID for processing.
  If the same ID is submitted again, SQLite skips the duplicate and PagePulse leaves the failure
  count and incident status alone.

---

## Scalability

At scale, PagePulse can run as multiple stateless API instances behind a load balancer, with Redis providing shared cache and rate-limit state. A queue and worker processes can handle longer-running audits, while centralized metrics, logs, tracing, and alerts provide operational visibility.

---

## Project Structure

```text
PagePulse/
├── .github/
│   └── workflows/
│       └── ci.yml
├── docs/
│   ├── architecture.md
│   └── task-b.md
├── public/
│   ├── index.html
│   ├── script.js
│   └── styles.css
├── src/
│   ├── config/
│   ├── controllers/
│   ├── middleware/
│   ├── routes/
│   ├── services/
│   ├── utils/
│   ├── app.ts
│   └── server.ts
├── tests/
│   ├── integration/
│   └── unit/
├── .env.example
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

---

## Future Improvements

- Extend the scheduled checks' public-destination policy to on-demand audits.
- Add per-origin concurrency controls.
- Publish an OpenAPI specification with contract tests.

---

## Author

Soumya Saxena

---

## License

MIT
