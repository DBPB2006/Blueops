const { resolveRuntime, assertSingleLineSafe } = require('./runtime-map');

const INSTALL_ONLY_CMD_REGEX = /^(npm\s+(ci|install)|yarn(\s+install)?|pnpm\s+install)(\s+--[a-z-]+)*$/i;

function findConnectedPrivateApi(component, blueprint) {
  if (!blueprint || !Array.isArray(blueprint.components) || !Array.isArray(blueprint.connections)) {
    return null;
  }
  const compMap = new Map(blueprint.components.map((c) => [c.id, c]));
  for (const conn of blueprint.connections) {
    if (conn.from === component.id) {
      const target = compMap.get(conn.to);
      if (target && target.kind === 'api_service' && target.zone === 'private') {
        return target;
      }
    }
  }
  return null;
}

function renderNodeInstallStep() {
  return [
    'COPY package*.json pnpm-lock.yaml* yarn.lock* ./',
    'RUN if [ -f pnpm-lock.yaml ]; then corepack enable && pnpm install --frozen-lockfile; elif [ -f yarn.lock ]; then yarn install --frozen-lockfile; elif [ -f package-lock.json ]; then npm ci; else npm install; fi'
  ];
}

function renderStaticFrontendDockerfile(component, blueprint) {
  const { id, config } = component;
  const runtimeInfo = resolveRuntime(config.runtime);
  const buildCommand = assertSingleLineSafe(config.buildCommand, `${id}.config.buildCommand`);
  const outputDir = assertSingleLineSafe(config.outputDir, `${id}.config.outputDir`).replace(/^\/+/, '');
  const envVars = Array.isArray(config.envVars) ? config.envVars : [];

  const buildArgLines = [];
  for (const key of envVars) {
    const safeKey = assertSingleLineSafe(key, `${id}.config.envVars`);
    buildArgLines.push(`ARG ${safeKey}`, `ENV ${safeKey}=$${safeKey}`);
  }

  const privateApi = findConnectedPrivateApi(component, blueprint);
  const nginxLines = [
    'server {',
    '  listen 80;',
    '  server_name _;',
    '  root /usr/share/nginx/html;',
    '  index index.html;',
    '  location = /health { return 200 "ok"; add_header Content-Type text/plain; }'
  ];

  if (privateApi) {
    const apiPort = Number(privateApi.config.port);
    nginxLines.push(
      `  location /api/ { proxy_pass http://${privateApi.id}:${apiPort}; proxy_set_header Host $host; proxy_set_header X-Real-IP $remote_addr; }`
    );
  }

  nginxLines.push(
    '  location / { try_files $uri $uri/ /index.html; }',
    '}'
  );
  const escapedNginxPrintf = nginxLines.map((l) => `'${l.replace(/'/g, "'\\''")}'`).join(' ');

  return [
    `# BlueOps Multi-Stage Dockerfile for static_frontend '${id}'`,
    `FROM ${runtimeInfo.builderImage} AS builder`,
    'WORKDIR /app',
    ...renderNodeInstallStep(),
    'COPY . .',
    ...buildArgLines,
    `RUN ${buildCommand}`,
    '',
    `FROM ${runtimeInfo.baseImage}`,
    `RUN printf '%s\\n' ${escapedNginxPrintf} > /etc/nginx/conf.d/default.conf`,
    `COPY --from=builder /app/${outputDir} /usr/share/nginx/html`,
    'EXPOSE 80',
    'HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 CMD wget -qO- http://127.0.0.1:80/health || exit 1',
    'CMD ["nginx", "-g", "daemon off;"]',
    ''
  ].join('\n');
}

function hasMongoComponent(blueprint) {
  return Boolean(
    blueprint &&
    Array.isArray(blueprint.components) &&
    blueprint.components.some((c) => c && c.kind === 'mongodb')
  );
}

function renderNodeServiceDockerfile(component, { isApi, needsDocumentDbCa = false }) {
  const { id, config } = component;
  const runtimeInfo = resolveRuntime(config.runtime);
  const startCommand = assertSingleLineSafe(config.startCommand, `${id}.config.startCommand`);
  const buildCommand = config.buildCommand
    ? assertSingleLineSafe(config.buildCommand, `${id}.config.buildCommand`)
    : null;

  const isInstallOnly = !buildCommand || INSTALL_ONLY_CMD_REGEX.test(buildCommand);

  const caLines = needsDocumentDbCa
    ? [
        'RUN mkdir -p /etc/ssl/certs && node -e "fetch(\'https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem\').then(r=>{if(!r.ok)throw new Error(r.status);return r.text()}).then(t=>require(\'fs\').writeFileSync(\'/etc/ssl/certs/aws-global-bundle.pem\',t))"',
        'ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/aws-global-bundle.pem'
      ]
    : [];

  const lines = [
    `# BlueOps Dockerfile for ${component.kind} '${id}'`,
    `FROM ${runtimeInfo.baseImage}`,
    'WORKDIR /app',
    ...(isInstallOnly && buildCommand
      ? ['COPY package*.json pnpm-lock.yaml* yarn.lock* ./', `RUN ${buildCommand}`, 'COPY . .']
      : [...renderNodeInstallStep(), 'COPY . .', ...(buildCommand ? [`RUN ${buildCommand}`] : [])]
    ),
    ...caLines,
    'RUN chown -R node:node /app',
    'USER node'
  ];

  if (isApi) {
    const port = Number(config.port);
    const healthPath = assertSingleLineSafe(config.healthPath, `${id}.config.healthPath`);
    lines.push(
      `EXPOSE ${port}`,
      `HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:${port}${healthPath}').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`
    );
  }

  lines.push(`CMD ["sh", "-c", "${startCommand.replace(/"/g, '\\"')}"]`, '');
  return lines.join('\n');
}

function renderPythonServiceDockerfile(component, { isApi }) {
  const { id, config } = component;
  const runtimeInfo = resolveRuntime(config.runtime);
  const startCommand = assertSingleLineSafe(config.startCommand, `${id}.config.startCommand`);
  const buildCommand = config.buildCommand
    ? assertSingleLineSafe(config.buildCommand, `${id}.config.buildCommand`)
    : 'if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi';

  const lines = [
    `# BlueOps Dockerfile for ${component.kind} '${id}'`,
    `FROM ${runtimeInfo.baseImage}`,
    'WORKDIR /app',
    'RUN addgroup --system app && adduser --system --ingroup app appuser',
    'COPY requirements*.txt ./',
    `RUN ${buildCommand}`,
    'COPY --chown=appuser:app . .',
    'USER appuser'
  ];

  if (isApi) {
    const port = Number(config.port);
    const healthPath = assertSingleLineSafe(config.healthPath, `${id}.config.healthPath`);
    lines.push(
      `EXPOSE ${port}`,
      `HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:${port}${healthPath}')"`
    );
  }

  lines.push(`CMD ["sh", "-c", "${startCommand.replace(/"/g, '\\"')}"]`, '');
  return lines.join('\n');
}

function renderDockerfile(component, blueprint = null) {
  const runtimeInfo = resolveRuntime(component?.config?.runtime);
  if (!runtimeInfo.supported) {
    throw new Error(`Unsupported Docker runtime '${component?.config?.runtime}' for '${component?.id}'`);
  }

  if (component.kind === 'static_frontend') {
    return renderStaticFrontendDockerfile(component, blueprint);
  }

  const isApi = component.kind === 'api_service';
  if (runtimeInfo.family === 'node') {
    return renderNodeServiceDockerfile(component, {
      isApi,
      needsDocumentDbCa: hasMongoComponent(blueprint)
    });
  }
  if (runtimeInfo.family === 'python') {
    return renderPythonServiceDockerfile(component, { isApi });
  }

  throw new Error(`Unsupported runtime family '${runtimeInfo.family}' for '${component.id}'`);
}

module.exports = {
  renderDockerfile,
  findConnectedPrivateApi
};
