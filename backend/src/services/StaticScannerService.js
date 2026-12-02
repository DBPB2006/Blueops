const fs = require('node:fs');
const path = require('node:path');
const { AnalysisResultSchema } = require('@blueops/schema');

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  '__pycache__',
  '.venv',
  'venv'
]);

const CODE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py']);
const MAX_SCAN_FILES = 5000;
const MAX_CODE_FILE_BYTES = 256 * 1024;
const ENV_KEY_REGEX = /^[A-Z][A-Z0-9_]*$/;

function toRelativePosix(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath).replace(/\\/g, '/');
  return rel === '' ? '.' : rel;
}

function sanitizeServiceId(raw, usedIds) {
  let base = String(raw || 'service')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);

  if (!base) base = 'service';
  let candidate = base;
  let counter = 2;
  while (usedIds.has(candidate)) {
    const suffix = `-${counter++}`;
    candidate = `${base.slice(0, 32 - suffix.length)}${suffix}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readTextSafe(filePath, maxBytes = MAX_CODE_FILE_BYTES) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function walkRepoFiles(rootDir) {
  const files = [];
  const stack = [rootDir];

  while (stack.length > 0 && files.length < MAX_SCAN_FILES) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        stack.push(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
        if (files.length >= MAX_SCAN_FILES) break;
      }
    }
  }

  return files;
}

function detectPackageManager(serviceDir, repoRoot) {
  const checkDirs = serviceDir === repoRoot ? [repoRoot] : [serviceDir, repoRoot];
  for (const dir of checkDirs) {
    if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
    if (fs.existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
    if (fs.existsSync(path.join(dir, 'package-lock.json'))) return 'npm';
  }
  return 'unknown';
}

function parseEnvExampleKeys(content) {
  const keys = [];
  if (!content) return keys;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/);
    if (match && ENV_KEY_REGEX.test(match[1])) {
      keys.push(match[1]);
    }
  }
  return keys;
}

function extractCodeHints(serviceDir, repoRoot, serviceFiles) {
  const envKeys = new Set();
  const evidence = [];
  let port;
  let healthPath;
  let hasCommittedEnv = false;

  for (const fullPath of serviceFiles) {
    const relPath = toRelativePosix(repoRoot, fullPath);
    const baseName = path.basename(fullPath);

    if (
      baseName === '.env.example' ||
      baseName === '.env.sample' ||
      baseName === '.env.template'
    ) {
      const text = readTextSafe(fullPath);
      const keys = parseEnvExampleKeys(text);
      for (const k of keys) envKeys.add(k);
      if (keys.length > 0) {
        evidence.push({ file: relPath, signal: `env-template:${keys.join(',')}` });
      }
      continue;
    }

    if (baseName === '.env' || baseName === '.env.local') {
      hasCommittedEnv = true;
      // Extract only variable names, never values
      const text = readTextSafe(fullPath);
      for (const k of parseEnvExampleKeys(text)) {
        envKeys.add(k);
      }
      continue;
    }

    const ext = path.extname(baseName).toLowerCase();
    if (!CODE_EXTENSIONS.has(ext)) continue;

    const text = readTextSafe(fullPath);
    if (!text) continue;

    for (const match of text.matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g)) {
      if (ENV_KEY_REGEX.test(match[1])) envKeys.add(match[1]);
    }
    for (const match of text.matchAll(/\bimport\.meta\.env\.([A-Z][A-Z0-9_]*)\b/g)) {
      if (ENV_KEY_REGEX.test(match[1])) envKeys.add(match[1]);
    }

    if (!port) {
      const portMatch =
        text.match(/process\.env\.PORT\s*\|\|\s*(\d{2,5})/) ||
        text.match(/process\.env\.PORT\s*\?\?\s*(\d{2,5})/) ||
        text.match(/\.listen\(\s*(\d{2,5})\b/) ||
        text.match(/PORT\s*=\s*(\d{2,5})\b/);
      if (portMatch) {
        const parsedPort = Number(portMatch[1]);
        if (parsedPort >= 1 && parsedPort <= 65535) {
          port = parsedPort;
          evidence.push({ file: relPath, signal: `port:${parsedPort}` });
        }
      }
    }

    if (!healthPath) {
      const healthMatch =
        text.match(/\.(?:get|use)\(\s*['"`](\/(?:api\/)?healthz?)['"`]/) ||
        text.match(/@Get\(\s*['"`](healthz?)['"`]\s*\)/);
      if (healthMatch) {
        const rawHealth = healthMatch[1];
        healthPath = rawHealth.startsWith('/') ? rawHealth : `/${rawHealth}`;
        evidence.push({ file: relPath, signal: `health:${healthPath}` });
      }
    }
  }

  return {
    envVarKeys: Array.from(envKeys).sort(),
    port,
    healthPath,
    evidence,
    hasCommittedEnv
  };
}

function detectViteOutDir(serviceDir) {
  for (const name of ['vite.config.js', 'vite.config.ts', 'vite.config.mjs']) {
    const content = readTextSafe(path.join(serviceDir, name));
    if (!content) continue;
    const match = content.match(/outDir\s*:\s*['"`]([^'"`]+)['"`]/);
    if (match) return match[1];
  }
  return 'dist';
}

function parseNodeMajorRuntime(pkg) {
  const engine = String(pkg?.engines?.node || '');
  if (/22/.test(engine)) return 'node22';
  if (/18/.test(engine)) return 'node18';
  return 'node20';
}

function classifyJsPackage(pkg, relPkgPath, serviceDir, repoRoot, serviceFiles, usedIds) {
  const deps = {
    ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {})
  };
  const scripts = pkg.scripts || {};
  const hasFrontendLib = Boolean(
    deps.react || deps['react-dom'] || deps.vue || deps.svelte || deps['@angular/core']
  );
  const hasVite = Boolean(deps.vite);
  const hasCra = Boolean(deps['react-scripts']);
  const hasNext = Boolean(deps.next);
  const hasBackendFramework = Boolean(
    deps.express || deps.fastify || deps['@nestjs/core'] || deps.koa || deps.hono
  );
  const hasWorkerLib = Boolean(deps.bullmq || deps.bull || deps.agenda || deps['node-cron'] || deps.bree);

  // Skip root monorepo coordinator package.json if it defines workspaces and has no app framework
  const isWorkspaceRoot =
    serviceDir === repoRoot &&
    Boolean(pkg.workspaces) &&
    !hasFrontendLib &&
    !hasVite &&
    !hasNext &&
    !hasBackendFramework &&
    !hasWorkerLib &&
    !scripts.start;

  if (isWorkspaceRoot) {
    return null;
  }

  const evidence = [];
  let role = 'unknown';
  let framework;
  let runtime = parseNodeMajorRuntime(pkg);
  let outputDir;
  let buildCommand = typeof scripts.build === 'string' ? 'npm run build' : undefined;
  let startCommand = typeof scripts.start === 'string' ? 'npm start' : undefined;

  if (hasNext) {
    role = 'fullstack';
    framework = 'nextjs';
    evidence.push({ file: relPkgPath, signal: 'dependency:next' });
  } else if ((hasVite || hasCra || hasFrontendLib) && !hasBackendFramework) {
    role = 'static_frontend';
    runtime = 'static';
    if (hasVite) {
      framework = deps.react ? 'react-vite' : deps.vue ? 'vue-vite' : 'vite';
      outputDir = detectViteOutDir(serviceDir);
      evidence.push({ file: relPkgPath, signal: 'dependency:vite' });
    } else if (hasCra) {
      framework = 'create-react-app';
      outputDir = 'build';
      evidence.push({ file: relPkgPath, signal: 'dependency:react-scripts' });
    } else {
      framework = deps.react ? 'react' : 'frontend';
      outputDir = 'dist';
      evidence.push({ file: relPkgPath, signal: 'dependency:frontend-ui' });
    }
    buildCommand = buildCommand || 'npm run build';
    startCommand = undefined;
  } else if (hasBackendFramework) {
    role = 'api_service';
    if (deps['@nestjs/core']) {
      framework = 'nestjs';
      evidence.push({ file: relPkgPath, signal: 'dependency:@nestjs/core' });
    } else if (deps.fastify) {
      framework = 'fastify';
      evidence.push({ file: relPkgPath, signal: 'dependency:fastify' });
    } else if (deps.express) {
      framework = 'express';
      evidence.push({ file: relPkgPath, signal: 'dependency:express' });
    } else if (deps.hono) {
      framework = 'hono';
      evidence.push({ file: relPkgPath, signal: 'dependency:hono' });
    } else {
      framework = 'koa';
      evidence.push({ file: relPkgPath, signal: 'dependency:koa' });
    }
    if (!startCommand && typeof pkg.main === 'string' && pkg.main.trim()) {
      startCommand = `node ${pkg.main.trim()}`;
    }
    startCommand = startCommand || 'npm start';
  } else if (hasWorkerLib) {
    role = 'background_worker';
    framework = deps.bullmq ? 'bullmq' : deps.bull ? 'bull' : 'node-worker';
    evidence.push({ file: relPkgPath, signal: `dependency:${framework}` });
    if (!startCommand && typeof pkg.main === 'string' && pkg.main.trim()) {
      startCommand = `node ${pkg.main.trim()}`;
    }
    startCommand = startCommand || 'npm start';
  } else if (scripts.start || pkg.main) {
    role = 'api_service';
    framework = 'nodejs';
    evidence.push({ file: relPkgPath, signal: scripts.start ? 'script:start' : 'field:main' });
    startCommand = startCommand || `node ${pkg.main}`;
  } else {
    return null;
  }

  const rootDir = toRelativePosix(repoRoot, serviceDir);
  const hints = extractCodeHints(serviceDir, repoRoot, serviceFiles);
  evidence.push(...hints.evidence);

  const packageManager = detectPackageManager(serviceDir, repoRoot);
  if (packageManager === 'pnpm' && buildCommand === 'npm run build') buildCommand = 'pnpm build';
  if (packageManager === 'yarn' && buildCommand === 'npm run build') buildCommand = 'yarn build';
  if (packageManager === 'pnpm' && startCommand === 'npm start') startCommand = 'pnpm start';
  if (packageManager === 'yarn' && startCommand === 'npm start') startCommand = 'yarn start';

  const rawId = rootDir === '.' ? (pkg.name || role) : path.basename(serviceDir);
  const id = sanitizeServiceId(rawId.replace(/^@[^/]+\//, ''), usedIds);
  const hasDockerfile =
    fs.existsSync(path.join(serviceDir, 'Dockerfile')) ||
    fs.existsSync(path.join(repoRoot, `Dockerfile.${id}`));

  if (hasDockerfile) {
    evidence.push({
      file: fs.existsSync(path.join(serviceDir, 'Dockerfile'))
        ? toRelativePosix(repoRoot, path.join(serviceDir, 'Dockerfile'))
        : `Dockerfile.${id}`,
      signal: 'file:Dockerfile'
    });
  }

  const port =
    hints.port ||
    (role === 'api_service' ? 3000 : role === 'fullstack' ? 3000 : undefined);

  const confidence =
    framework && evidence.length >= 2 ? 'high' : framework ? 'medium' : 'low';

  return {
    service: {
      id,
      role,
      rootDir,
      runtime,
      ...(framework ? { framework } : {}),
      packageManager,
      ...(buildCommand ? { buildCommand } : {}),
      ...(startCommand ? { startCommand } : {}),
      ...(outputDir ? { outputDir } : {}),
      ...(port ? { port } : {}),
      ...(hints.healthPath ? { healthPath: hints.healthPath } : {}),
      envVarKeys: hints.envVarKeys,
      hasDockerfile,
      confidence,
      evidence
    },
    hasCommittedEnv: hints.hasCommittedEnv,
    deps
  };
}

function detectPythonService(serviceDir, repoRoot, serviceFiles, usedIds) {
  const reqPath = path.join(serviceDir, 'requirements.txt');
  const pyprojectPath = path.join(serviceDir, 'pyproject.toml');
  const hasReq = fs.existsSync(reqPath);
  const hasPyproject = fs.existsSync(pyprojectPath);
  if (!hasReq && !hasPyproject) return null;

  const relFile = toRelativePosix(repoRoot, hasReq ? reqPath : pyprojectPath);
  const rawText = (readTextSafe(reqPath) || '') + '\n' + (readTextSafe(pyprojectPath) || '');
  const lower = rawText.toLowerCase();

  let role = 'api_service';
  let framework = 'python';
  let startCommand = 'python main.py';

  if (lower.includes('fastapi')) {
    framework = 'fastapi';
    startCommand = 'uvicorn main:app --host 0.0.0.0 --port 8000';
  } else if (lower.includes('flask')) {
    framework = 'flask';
    startCommand = 'gunicorn app:app';
  } else if (lower.includes('django')) {
    framework = 'django';
    startCommand = 'gunicorn config.wsgi';
  } else if (lower.includes('celery')) {
    role = 'background_worker';
    framework = 'celery';
    startCommand = 'celery -A app worker --loglevel=info';
  }

  const rootDir = toRelativePosix(repoRoot, serviceDir);
  const id = sanitizeServiceId(rootDir === '.' ? framework : path.basename(serviceDir), usedIds);
  const hints = extractCodeHints(serviceDir, repoRoot, serviceFiles);
  const evidence = [{ file: relFile, signal: `python:${framework}` }, ...hints.evidence];

  const pyDeps = {};
  if (lower.includes('psycopg') || lower.includes('asyncpg') || lower.includes('sqlalchemy')) {
    pyDeps.pg = '*';
  }
  if (lower.includes('pymysql') || lower.includes('mysqlclient')) {
    pyDeps.mysql2 = '*';
  }
  if (lower.includes('pymongo') || lower.includes('motor')) {
    pyDeps.mongoose = '*';
  }
  if (lower.includes('redis')) {
    pyDeps.redis = '*';
  }
  if (lower.includes('boto3')) {
    pyDeps['@aws-sdk/client-s3'] = '*';
  }

  return {
    service: {
      id,
      role,
      rootDir,
      runtime: 'python312',
      framework,
      packageManager: 'unknown',
      startCommand,
      ...(role === 'api_service' ? { port: hints.port || 8000 } : {}),
      ...(hints.healthPath ? { healthPath: hints.healthPath } : {}),
      envVarKeys: hints.envVarKeys,
      hasDockerfile: fs.existsSync(path.join(serviceDir, 'Dockerfile')),
      confidence: framework === 'python' ? 'low' : 'medium',
      evidence
    },
    hasCommittedEnv: hints.hasCommittedEnv,
    deps: pyDeps
  };
}

function addDepEvidence(depMap, kind, confidence, file, signal) {
  if (!depMap.has(kind)) {
    depMap.set(kind, { kind, confidence, evidence: [] });
  }
  const entry = depMap.get(kind);
  const rank = { high: 3, medium: 2, low: 1 };
  if (rank[confidence] > rank[entry.confidence]) {
    entry.confidence = confidence;
  }
  if (!entry.evidence.some((e) => e.file === file && e.signal === signal)) {
    entry.evidence.push({ file, signal });
  }
}

function detectDependenciesFromFiles(repoRoot, allFiles, serviceResults) {
  const depMap = new Map();

  // 1. Package dependencies per service
  for (const res of serviceResults) {
    const deps = res.deps || {};
    const svcDir = res.service.rootDir === '.' ? 'package.json' : `${res.service.rootDir}/package.json`;

    if (deps.pg || deps.postgres || deps['pg-promise'] || deps.typeorm) {
      addDepEvidence(depMap, 'postgres', 'high', svcDir, 'dependency:pg');
    }
    if (deps.mysql || deps.mysql2) {
      addDepEvidence(depMap, 'mysql', 'high', svcDir, 'dependency:mysql2');
    }
    if (deps.mongoose || deps.mongodb) {
      addDepEvidence(depMap, 'mongodb', 'high', svcDir, 'dependency:mongoose/mongodb');
    }
    if (deps.redis || deps.ioredis || deps['@upstash/redis']) {
      addDepEvidence(depMap, 'redis', 'high', svcDir, 'dependency:redis');
    }
    if (deps.bullmq || deps.bull || deps.amqplib || deps['@aws-sdk/client-sqs']) {
      addDepEvidence(depMap, 'queue', 'high', svcDir, 'dependency:queue');
    }
    if (deps['@aws-sdk/client-s3'] || deps['multer-s3']) {
      addDepEvidence(depMap, 'storage_bucket', 'high', svcDir, 'dependency:s3');
    }

    for (const key of res.service.envVarKeys) {
      if (key.includes('POSTGRES') || key === 'DATABASE_URL') {
        addDepEvidence(depMap, 'postgres', 'medium', res.service.rootDir, `env:${key}`);
      }
      if (key.includes('MYSQL')) {
        addDepEvidence(depMap, 'mysql', 'medium', res.service.rootDir, `env:${key}`);
      }
      if (key.includes('MONGO')) {
        addDepEvidence(depMap, 'mongodb', 'medium', res.service.rootDir, `env:${key}`);
      }
      if (key.includes('REDIS')) {
        addDepEvidence(depMap, 'redis', 'medium', res.service.rootDir, `env:${key}`);
      }
      if (key.includes('SQS') || key.includes('RABBITMQ') || key.includes('QUEUE_URL')) {
        addDepEvidence(depMap, 'queue', 'medium', res.service.rootDir, `env:${key}`);
      }
      if (key.includes('S3_BUCKET') || key.includes('STORAGE_BUCKET')) {
        addDepEvidence(depMap, 'storage_bucket', 'medium', res.service.rootDir, `env:${key}`);
      }
    }
  }

  // 2. Prisma schemas & docker-compose files across repo
  let hasDockerCompose = false;
  for (const fullPath of allFiles) {
    const relPath = toRelativePosix(repoRoot, fullPath);
    const base = path.basename(fullPath);

    if (base === 'schema.prisma') {
      const text = readTextSafe(fullPath) || '';
      const provMatch = text.match(/provider\s*=\s*["'](postgresql|postgres|mysql|mongodb)["']/i);
      if (provMatch) {
        const raw = provMatch[1].toLowerCase();
        const kind = raw === 'postgresql' ? 'postgres' : raw;
        addDepEvidence(depMap, kind, 'high', relPath, `prisma:provider=${raw}`);
      }
    }

    if (
      base === 'docker-compose.yml' ||
      base === 'docker-compose.yaml' ||
      base === 'compose.yml' ||
      base === 'compose.yaml'
    ) {
      hasDockerCompose = true;
      const text = (readTextSafe(fullPath) || '').toLowerCase();
      if (text.includes('image: postgres')) {
        addDepEvidence(depMap, 'postgres', 'high', relPath, 'compose:image=postgres');
      }
      if (text.includes('image: mysql') || text.includes('image: mariadb')) {
        addDepEvidence(depMap, 'mysql', 'high', relPath, 'compose:image=mysql');
      }
      if (text.includes('image: mongo')) {
        addDepEvidence(depMap, 'mongodb', 'high', relPath, 'compose:image=mongo');
      }
      if (text.includes('image: redis')) {
        addDepEvidence(depMap, 'redis', 'high', relPath, 'compose:image=redis');
      }
      if (text.includes('image: rabbitmq')) {
        addDepEvidence(depMap, 'queue', 'high', relPath, 'compose:image=rabbitmq');
      }
    }
  }

  // If Prisma gave strong postgres/mysql/mongo, prefer high-confidence DB rather than duplicating postgres from generic DATABASE_URL
  if ((depMap.has('mysql') || depMap.has('mongodb')) && depMap.has('postgres')) {
    const pgEntry = depMap.get('postgres');
    const onlyGenericDatabaseUrl = pgEntry.evidence.every((e) => e.signal === 'env:DATABASE_URL');
    if (onlyGenericDatabaseUrl) {
      depMap.delete('postgres');
    }
  }

  return {
    dependencies: Array.from(depMap.values()).sort((a, b) => a.kind.localeCompare(b.kind)),
    hasDockerCompose
  };
}

function createStaticScannerService() {
  function scanDirectory(repoRoot, sourceMeta, options = {}) {
    const allFiles = walkRepoFiles(repoRoot);
    const warnings = [...(options.warnings || [])];

    // Group files by candidate service directories (folders containing package.json or requirements.txt/pyproject.toml)
    const serviceDirSet = new Set();
    for (const fullPath of allFiles) {
      const base = path.basename(fullPath);
      if (base === 'package.json' || base === 'requirements.txt' || base === 'pyproject.toml') {
        serviceDirSet.add(path.dirname(fullPath));
      }
    }

    const sortedServiceDirs = Array.from(serviceDirSet).sort((a, b) => a.localeCompare(b));
    const usedIds = new Set();
    const serviceResults = [];
    let rootHasWorkspaces = false;

    const rootPkg = readJsonSafe(path.join(repoRoot, 'package.json'));
    if (rootPkg?.workspaces || fs.existsSync(path.join(repoRoot, 'pnpm-workspace.yaml'))) {
      rootHasWorkspaces = true;
    }

    for (const svcDir of sortedServiceDirs) {
      const svcFiles = allFiles.filter(
        (f) => f === svcDir || f.startsWith(svcDir + path.sep)
      );
      const pkgPath = path.join(svcDir, 'package.json');
      let detected = null;

      if (fs.existsSync(pkgPath)) {
        const pkg = readJsonSafe(pkgPath);
        if (pkg) {
          detected = classifyJsPackage(
            pkg,
            toRelativePosix(repoRoot, pkgPath),
            svcDir,
            repoRoot,
            svcFiles,
            usedIds
          );
        }
      }

      if (!detected) {
        detected = detectPythonService(svcDir, repoRoot, svcFiles, usedIds);
      }

      if (detected) {
        serviceResults.push(detected);
      }
    }

    if (serviceResults.some((r) => r.hasCommittedEnv)) {
      warnings.push(
        'Detected a committed .env file; BlueOps extracted only variable key names and ignored all secret values.'
      );
    }

    if (serviceResults.length === 0) {
      warnings.push(
        'No standard JS/TS or Python web services were automatically detected; you can configure components manually in Blueprint Studio.'
      );
    }

    const { dependencies, hasDockerCompose } = detectDependenciesFromFiles(
      repoRoot,
      allFiles,
      serviceResults
    );

    const isMonorepo = rootHasWorkspaces || serviceResults.length > 1;

    const result = {
      schemaVersion: 1,
      ...(options.projectId ? { projectId: options.projectId } : {}),
      source: {
        type: sourceMeta.type,
        location: sourceMeta.location,
        ...(sourceMeta.branch ? { branch: sourceMeta.branch } : {}),
        scannedAt: sourceMeta.scannedAt || new Date().toISOString()
      },
      isMonorepo,
      services: serviceResults.map((r) => r.service),
      dependencies,
      hasDockerCompose,
      warnings
    };

    return AnalysisResultSchema.parse(result);
  }

  return {
    scanDirectory
  };
}

const defaultScanner = createStaticScannerService();

module.exports = {
  ...defaultScanner,
  createStaticScannerService,
  parseEnvExampleKeys
};
