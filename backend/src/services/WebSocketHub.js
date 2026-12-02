const jwt = require('jsonwebtoken');
const { WebSocketServer, WebSocket } = require('ws');
const { prisma } = require('../config/db');
const { verifyRunnerToken } = require('../middleware/runnerAuthMiddleware');

const WS_PATH_REGEX = /^\/ws\/deployments\/([A-Za-z0-9_-]+)$/;
const MAX_WS_LOG_CHUNK_BYTES = 64 * 1024;
const LOG_FLUSH_INTERVAL_MS = 400;

function writeUpgradeError(socket, statusCode, reason) {
  try {
    socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore socket write errors during teardown
  }
  socket.destroy();
}

function extractTokenFromUpgradeReq(req) {
  const authHeader = req.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  try {
    const parsedUrl = new URL(req.url, 'http://localhost');
    return parsedUrl.searchParams.get('token') || null;
  } catch {
    return null;
  }
}

function createWebSocketHub({
  db = prisma,
  deploymentService,
  getUserSecret = () => process.env.JWT_SECRET,
  getRunnerSecret = () => process.env.RUNNER_JWT_SECRET || process.env.JWT_SECRET,
  flushIntervalMs = LOG_FLUSH_INTERVAL_MS
} = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  const rooms = new Map();
  const logBuffers = new Map();
  const flushTimers = new Map();

  function addClientToRoom(jobId, ws, role) {
    if (!rooms.has(jobId)) {
      rooms.set(jobId, new Set());
    }
    const client = { ws, role };
    rooms.get(jobId).add(client);
    return client;
  }

  function removeClientFromRoom(jobId, client) {
    const room = rooms.get(jobId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      rooms.delete(jobId);
    }
  }

  function broadcastJobEvent(jobId, event) {
    const room = rooms.get(jobId);
    if (!room || room.size === 0) return;

    const payload = JSON.stringify({
      ...event,
      jobId,
      ts: event.ts || new Date().toISOString()
    });

    for (const client of room) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  async function flushLogs(jobId) {
    const timer = flushTimers.get(jobId);
    if (timer) {
      clearTimeout(timer);
      flushTimers.delete(jobId);
    }

    const buffered = logBuffers.get(jobId);
    if (!buffered) return;
    logBuffers.delete(jobId);

    if (deploymentService && typeof deploymentService.appendLogs === 'function') {
      try {
        await deploymentService.appendLogs(jobId, buffered);
      } catch {
        // Ignore persistence errors if job/project was deleted concurrently
      }
    }
  }

  function scheduleLogFlush(jobId, chunk) {
    const existing = logBuffers.get(jobId) || '';
    logBuffers.set(jobId, existing + chunk);

    if (!flushTimers.has(jobId)) {
      const timer = setTimeout(() => {
        flushLogs(jobId);
      }, flushIntervalMs);
      if (typeof timer.unref === 'function') timer.unref();
      flushTimers.set(jobId, timer);
    }
  }

  async function authenticateUpgrade(req, jobId) {
    const token = extractTokenFromUpgradeReq(req);
    if (!token) {
      return { ok: false, status: 401, reason: 'Unauthorized' };
    }

    // Check runner token first when decoded as runner scope
    let decoded;
    let isRunnerToken = false;
    try {
      decoded = verifyRunnerToken(token, getRunnerSecret);
      isRunnerToken = true;
    } catch {
      isRunnerToken = false;
    }

    const job = await db.executionJob.findUnique({
      where: { id: jobId },
      include: {
        project: {
          select: { id: true, ownerId: true }
        }
      }
    });

    if (!job) {
      return { ok: false, status: 404, reason: 'Not Found' };
    }

    if (isRunnerToken) {
      if (
        decoded.jobId !== jobId ||
        decoded.projectId !== job.projectId ||
        decoded.userId !== job.project?.ownerId
      ) {
        return { ok: false, status: 403, reason: 'Forbidden' };
      }
      return { ok: true, role: 'runner', job };
    }

    const userSecret = typeof getUserSecret === 'function' ? getUserSecret() : getUserSecret;
    if (!userSecret) {
      return { ok: false, status: 500, reason: 'Internal Server Error' };
    }

    let userDecoded;
    try {
      userDecoded = jwt.verify(token, userSecret);
    } catch {
      return { ok: false, status: 401, reason: 'Unauthorized' };
    }

    if (!userDecoded || !userDecoded.id) {
      return { ok: false, status: 401, reason: 'Unauthorized' };
    }

    const user = await db.user.findUnique({
      where: { id: userDecoded.id },
      select: { id: true }
    });
    if (!user) {
      return { ok: false, status: 401, reason: 'Unauthorized' };
    }

    if (job.project?.ownerId !== user.id) {
      return { ok: false, status: 403, reason: 'Forbidden' };
    }

    return { ok: true, role: 'viewer', job };
  }

  function handleConnection(ws, req, authContext) {
    const { role, job } = authContext;
    const jobId = job.id;
    const client = addClientToRoom(jobId, ws, role);

    ws.send(
      JSON.stringify({
        type: 'snapshot',
        jobId,
        status: job.status,
        currentStep: job.currentStep || null,
        failedStep: job.failedStep || null,
        errorMessage: job.errorMessage || null,
        planSummary: job.planSummary || null,
        outputs: job.planSummary?.outputs || null,
        logs: job.logs || '',
        startedAt: job.startedAt || null,
        finishedAt: job.finishedAt || null
      })
    );

    ws.on('message', (rawData) => {
      if (role !== 'runner') {
        return;
      }

      let msg;
      try {
        msg = JSON.parse(String(rawData));
      } catch {
        return;
      }

      if (msg?.type === 'log' && typeof msg.chunk === 'string' && msg.chunk.length > 0) {
        if (Buffer.byteLength(msg.chunk, 'utf8') > MAX_WS_LOG_CHUNK_BYTES) {
          return;
        }
        const stream = msg.stream === 'stderr' ? 'stderr' : 'stdout';
        const ts = typeof msg.ts === 'string' ? msg.ts : new Date().toISOString();
        const stepId = typeof msg.stepId === 'string' ? msg.stepId : undefined;

        broadcastJobEvent(jobId, {
          type: 'log',
          stream,
          chunk: msg.chunk,
          ...(stepId ? { stepId } : {}),
          ts
        });

        scheduleLogFlush(jobId, msg.chunk);
      }
    });

    ws.on('close', async () => {
      removeClientFromRoom(jobId, client);
      await flushLogs(jobId);

      if (
        role === 'runner' &&
        deploymentService &&
        typeof deploymentService.handleRunnerDisconnect === 'function'
      ) {
        try {
          await deploymentService.handleRunnerDisconnect(jobId);
        } catch {
          // ignore disconnect handling errors during shutdown
        }
      }
    });
  }

  function attach(httpServer) {
    if (deploymentService && typeof deploymentService.setEventHub === 'function') {
      deploymentService.setEventHub({ broadcastJobEvent });
    }

    const onUpgrade = async (req, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(req.url, 'http://localhost').pathname;
      } catch {
        writeUpgradeError(socket, 400, 'Bad Request');
        return;
      }

      const match = pathname.match(WS_PATH_REGEX);
      if (!match) {
        writeUpgradeError(socket, 404, 'Not Found');
        return;
      }

      const jobId = match[1];
      let auth;
      try {
        auth = await authenticateUpgrade(req, jobId);
      } catch {
        writeUpgradeError(socket, 500, 'Internal Server Error');
        return;
      }

      if (!auth.ok) {
        writeUpgradeError(socket, auth.status, auth.reason);
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        handleConnection(ws, req, auth);
      });
    };

    httpServer.on('upgrade', onUpgrade);

    return () => {
      httpServer.off('upgrade', onUpgrade);
    };
  }

  async function close() {
    for (const jobId of Array.from(logBuffers.keys())) {
      await flushLogs(jobId);
    }
    for (const timer of flushTimers.values()) {
      clearTimeout(timer);
    }
    flushTimers.clear();

    for (const ws of wss.clients) {
      try {
        ws.terminate();
      } catch {
        // ignore termination errors
      }
    }

    await new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    attach,
    close,
    broadcastJobEvent,
    flushLogs,
    authenticateUpgrade,
    handleConnection
  };
}

module.exports = {
  createWebSocketHub,
  WS_PATH_REGEX
};
