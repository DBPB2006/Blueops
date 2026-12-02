const { WebSocket } = require('ws');

function normalizeApiBase(apiUrl) {
  return String(apiUrl || 'http://localhost:6700').replace(/\/+$/, '');
}

function toWebSocketUrl(apiUrl, jobId, token) {
  const base = normalizeApiBase(apiUrl);
  const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${wsBase}/ws/deployments/${encodeURIComponent(jobId)}?token=${encodeURIComponent(token)}`;
}

function createRunnerClient({
  apiUrl = 'http://localhost:6700',
  jobId,
  token,
  fetchImpl = globalThis.fetch,
  WebSocketImpl = WebSocket
} = {}) {
  const baseUrl = normalizeApiBase(apiUrl);

  async function request(method, route, body) {
    const res = await fetchImpl(`${baseUrl}/api/runner/jobs/${encodeURIComponent(jobId)}${route}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

    const json = await res.json();
    if (!res.ok) {
      const err = new Error(json?.message || `HTTP ${res.status} from Control Plane`);
      err.statusCode = res.status;
      err.details = json?.data;
      throw err;
    }
    return json.data;
  }

  function claimJob() {
    return request('POST', '/claim');
  }

  function getArtifacts() {
    return request('GET', '/artifacts');
  }

  function getJobStatus() {
    return request('GET', '');
  }

  function submitPlan(planSummary) {
    return request('POST', '/plan', planSummary);
  }

  function updateStatus(payload) {
    return request('POST', '/status', payload);
  }

  async function connectWebSocket({ onEvent } = {}) {
    const url = toWebSocketUrl(baseUrl, jobId, token);
    const ws = new WebSocketImpl(url);
    const listeners = new Set();

    if (typeof onEvent === 'function') {
      listeners.add(onEvent);
    }

    ws.on('message', (raw) => {
      let parsed;
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        return;
      }
      for (const fn of listeners) {
        fn(parsed);
      }
    });

    await new Promise((resolve, reject) => {
      const onOpen = () => {
        ws.off('error', onErr);
        resolve();
      };
      const onErr = (err) => {
        ws.off('open', onOpen);
        reject(err);
      };
      ws.once('open', onOpen);
      ws.once('error', onErr);
    });

    function sendLog({ stream = 'stdout', chunk, stepId } = {}) {
      if (!chunk || ws.readyState !== WebSocketImpl.OPEN) return;
      ws.send(
        JSON.stringify({
          type: 'log',
          stream,
          chunk,
          ...(stepId ? { stepId } : {}),
          ts: new Date().toISOString()
        })
      );
    }

    function subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    async function close() {
      if (ws.readyState === WebSocketImpl.CLOSED) return;
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            ws.terminate?.();
          } catch {
            // ignore
          }
          resolve();
        }, 500);
        ws.once('close', () => {
          clearTimeout(timer);
          resolve();
        });
        ws.close();
      });
    }

    return {
      ws,
      sendLog,
      subscribe,
      close
    };
  }

  async function waitForConfirmation({
    wsConn = null,
    pollIntervalMs = 2000,
    timeoutMs = 15 * 60 * 1000
  } = {}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let unsubscribe = null;
      let pollTimer = null;
      let timeoutTimer = null;

      function finish(outcome, err) {
        if (settled) return;
        settled = true;
        if (unsubscribe) unsubscribe();
        if (pollTimer) clearInterval(pollTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        if (err) reject(err);
        else resolve(outcome);
      }

      if (wsConn) {
        unsubscribe = wsConn.subscribe((evt) => {
          if (evt?.type === 'status') {
            if (evt.status === 'running') finish('confirmed');
            else if (evt.status === 'cancelled') finish('cancelled');
            else if (evt.status === 'failed') finish(null, new Error(evt.errorMessage || 'Job failed'));
          }
        });
      }

      pollTimer = setInterval(async () => {
        try {
          const st = await getJobStatus();
          if (st.status === 'running') finish('confirmed');
          else if (st.status === 'cancelled') finish('cancelled');
          else if (st.status === 'failed') finish(null, new Error(st.errorMessage || 'Job failed'));
        } catch {
          // ignore transient polling errors
        }
      }, pollIntervalMs);

      timeoutTimer = setTimeout(() => {
        finish(null, new Error('Timed out waiting for user confirmation of deployment plan'));
      }, timeoutMs);
    });
  }

  return {
    claimJob,
    getArtifacts,
    getJobStatus,
    submitPlan,
    updateStatus,
    connectWebSocket,
    waitForConfirmation
  };
}

module.exports = {
  createRunnerClient,
  normalizeApiBase,
  toWebSocketUrl
};
