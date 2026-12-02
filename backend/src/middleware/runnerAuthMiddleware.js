const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const ApiError = require('../utils/ApiError');
const { prisma } = require('../config/db');

const DEFAULT_RUNNER_TOKEN_TTL = '15m';

function defaultGetRunnerSecret() {
  return process.env.RUNNER_JWT_SECRET || process.env.JWT_SECRET;
}

function defaultGetSigningSecret() {
  return process.env.RUNNER_SIGNING_SECRET || process.env.JWT_SECRET;
}

function canonicalizeJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const entries = keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalizeJson(value[k])}`);
  return `{${entries.join(',')}}`;
}

function signJobManifest(manifest, getSecret = defaultGetSigningSecret) {
  const secret = typeof getSecret === 'function' ? getSecret() : getSecret;
  if (!secret) {
    throw new ApiError(500, 'Server runner signing configuration is missing');
  }
  const payload = canonicalizeJson(manifest);
  return crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

function verifyJobManifestSignature(manifest, signature, getSecret = defaultGetSigningSecret) {
  if (!signature || typeof signature !== 'string') return false;
  const expected = signJobManifest(manifest, getSecret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function signRunnerToken(
  { userId, projectId, jobId },
  {
    getSecret = defaultGetRunnerSecret,
    expiresIn = process.env.RUNNER_TOKEN_TTL || DEFAULT_RUNNER_TOKEN_TTL
  } = {}
) {
  const secret = typeof getSecret === 'function' ? getSecret() : getSecret;
  if (!secret) {
    throw new ApiError(500, 'Server runner JWT configuration is missing');
  }
  if (!userId || !projectId || !jobId) {
    throw new ApiError(400, 'userId, projectId, and jobId are required to issue a runner token');
  }

  const token = jwt.sign(
    {
      scope: 'runner',
      userId,
      projectId,
      jobId
    },
    secret,
    { expiresIn }
  );

  const decoded = jwt.decode(token);
  const expiresAt = decoded?.exp ? new Date(decoded.exp * 1000).toISOString() : null;

  return { token, expiresAt };
}

function verifyRunnerToken(token, getSecret = defaultGetRunnerSecret) {
  const secret = typeof getSecret === 'function' ? getSecret() : getSecret;
  if (!secret) {
    throw new ApiError(500, 'Server runner JWT configuration is missing');
  }

  let decoded;
  try {
    decoded = jwt.verify(token, secret);
  } catch {
    throw new ApiError(401, 'Invalid or expired runner token');
  }

  if (
    !decoded ||
    decoded.scope !== 'runner' ||
    typeof decoded.userId !== 'string' ||
    typeof decoded.projectId !== 'string' ||
    typeof decoded.jobId !== 'string'
  ) {
    throw new ApiError(401, 'Invalid runner token scope or claims');
  }

  return decoded;
}

function createProtectRunner({
  db = prisma,
  getSecret = defaultGetRunnerSecret
} = {}) {
  return async (req, res, next) => {
    const authHeader = req.headers?.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;

    if (!token) {
      throw new ApiError(401, 'Runner authorization token is required');
    }

    const decoded = verifyRunnerToken(token, getSecret);

    if (req.params?.jobId && req.params.jobId !== decoded.jobId) {
      throw new ApiError(403, 'Runner token is not authorized for this execution job');
    }

    const job = await db.executionJob.findUnique({
      where: { id: decoded.jobId },
      include: {
        project: {
          select: { id: true, ownerId: true }
        }
      }
    });

    if (!job) {
      throw new ApiError(404, `Execution job '${decoded.jobId}' not found`);
    }

    if (job.projectId !== decoded.projectId || job.project?.ownerId !== decoded.userId) {
      throw new ApiError(403, 'Runner token does not match project ownership');
    }

    req.runner = {
      userId: decoded.userId,
      projectId: decoded.projectId,
      jobId: decoded.jobId
    };
    req.executionJob = job;
    next();
  };
}

const protectRunner = createProtectRunner();

module.exports = {
  DEFAULT_RUNNER_TOKEN_TTL,
  canonicalizeJson,
  signJobManifest,
  verifyJobManifestSignature,
  signRunnerToken,
  verifyRunnerToken,
  createProtectRunner,
  protectRunner
};
