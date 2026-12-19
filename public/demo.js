import { createDemoState, recordDemoCheck, sampleHealthyChecks } from './demo-state.js';

const storageKey = 'pagepulse.monitoring-demo.v1';
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const secondsFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const sampleChecks = document.querySelector('#sample-checks');
const demoChecks = document.querySelector('#demo-checks');
const demoHealth = document.querySelector('#demo-health');
const incidentStatus = document.querySelector('#demo-incident-status');
const incidentDetails = document.querySelector('#demo-incident-details');
const openingTime = document.querySelector('#incident-opening-time');
const recoveryRow = document.querySelector('#incident-recovery-row');
const recoveryTime = document.querySelector('#incident-recovery-time');
const durationRow = document.querySelector('#incident-duration-row');
const durationText = document.querySelector('#incident-duration');

function isTimestamp(value) {
  return Number.isFinite(value) && Number.isFinite(new Date(value).getTime());
}

function readState() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (
      isTimestamp(saved?.startedAt) &&
      Number.isInteger(saved.consecutiveFailures) &&
      saved.consecutiveFailures >= 0 &&
      Array.isArray(saved.recentChecks) &&
      saved.recentChecks.length > 0 &&
      saved.recentChecks.every(
        (check) =>
          isTimestamp(check?.checkedAt) && ['healthy', 'unhealthy'].includes(check.outcome),
      ) &&
      (saved.incident === null ||
        (isTimestamp(saved.incident?.openedAt) &&
          (saved.incident.recoveredAt === null ||
            (isTimestamp(saved.incident.recoveredAt) &&
              Number.isFinite(saved.incident.durationMs)))))
    ) {
      return saved;
    }
  } catch {
    // Keep the demo usable when browser storage is unavailable.
  }

  return createDemoState(Date.now());
}

let state = readState();

function setTime(element, checkedAt) {
  element.dateTime = new Date(checkedAt).toISOString();
  element.textContent = dateFormat.format(checkedAt);
}

function renderChecks(list, checks) {
  list.replaceChildren(
    ...checks.map(({ outcome, checkedAt }) => {
      const item = document.createElement('li');
      const status = document.createElement('span');
      const time = document.createElement('time');

      status.dataset.outcome = outcome;
      status.textContent = outcome === 'healthy' ? 'Healthy' : 'Failed';
      setTime(time, checkedAt);
      item.append(status, time);
      return item;
    }),
  );
}

function renderDemo() {
  const { consecutiveFailures, incident, recentChecks } = state;
  const latest = recentChecks[0].outcome;
  demoHealth.dataset.outcome = latest;
  demoHealth.textContent = latest === 'healthy' ? 'Healthy' : 'Failed';

  const incidentOpen = incident?.recoveredAt === null;
  const incidentResolved = incident !== null && !incidentOpen;
  let status = 'Incident closed';
  if (incidentOpen) {
    status = 'Incident open';
  } else if (incidentResolved) {
    status = 'Incident resolved';
  }
  const failures = consecutiveFailures === 1 ? 'failure' : 'failures';
  incidentStatus.textContent = `${status} · ${consecutiveFailures} consecutive ${failures}`;
  incidentStatus.dataset.status = incidentOpen ? 'open' : 'closed';

  incidentDetails.hidden = incident === null;
  recoveryRow.hidden = !incidentResolved;
  durationRow.hidden = !incidentResolved;
  if (incident !== null) {
    setTime(openingTime, incident.openedAt);
  }
  if (incidentResolved) {
    setTime(recoveryTime, incident.recoveredAt);
    durationText.textContent = `${secondsFormat.format(incident.durationMs / 1_000)} s`;
  }

  renderChecks(demoChecks, recentChecks);
}

function updateState(nextState) {
  state = nextState;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // The current page can still use its in-memory state.
  }
  renderDemo();
}

document.querySelector('#simulate-failure').addEventListener('click', () => {
  updateState(recordDemoCheck(state, 'unhealthy', Date.now()));
});
document.querySelector('#simulate-recovery').addEventListener('click', () => {
  updateState(recordDemoCheck(state, 'healthy', Date.now()));
});
document.querySelector('#reset-demo').addEventListener('click', () => {
  updateState(createDemoState(state.startedAt));
});

renderChecks(sampleChecks, sampleHealthyChecks(state.startedAt, 5));
renderDemo();
