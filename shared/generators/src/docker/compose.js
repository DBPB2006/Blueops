const { assertSingleLineSafe } = require('./runtime-map');
const { findConnectedPrivateApi } = require('./dockerfile');

const HEALTHY_KINDS = new Set([
  'static_frontend',
  'api_service',
  'postgres',
  'mysql',
  'mongodb',
  'redis',
  'queue'
]);

function resolveComposeBuildPaths(component) {
  const rawRoot = (component.config?.rootDir || '.').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!rawRoot || rawRoot === '.') {
    return {
      context: '..',
      dockerfile: `docker/Dockerfile.${component.id}`
    };
  }
  const depth = rawRoot.split('/').filter(Boolean).length;
  const backToRepoRoot = '../'.repeat(depth);
  return {
    context: `../${rawRoot}`,
    dockerfile: `${backToRepoRoot}docker/Dockerfile.${component.id}`
  };
}

function resolveDependencies(component, blueprint, componentMap) {
  const depIds = new Set(Array.isArray(component.dependsOn) ? component.dependsOn : []);
  const connections = Array.isArray(blueprint.connections) ? blueprint.connections : [];
  for (const conn of connections) {
    if (conn.from === component.id && componentMap.has(conn.to)) {
      depIds.add(conn.to);
    }
  }
  return Array.from(depIds).filter((id) => id !== component.id).sort();
}

function renderDependsOn(depIds, componentMap) {
  if (depIds.length === 0) return [];
  const lines = ['    depends_on:'];
  for (const depId of depIds) {
    const depComp = componentMap.get(depId);
    const condition = depComp && HEALTHY_KINDS.has(depComp.kind)
      ? 'service_healthy'
      : 'service_started';
    lines.push(`      ${depId}:`, `        condition: ${condition}`);
  }
  return lines;
}

function renderNetworks(component, hasPrivateTier, blueprint) {
  if (component.kind === 'static_frontend') {
    if (findConnectedPrivateApi(component, blueprint)) {
      return ['    networks:', '      - blueops_public', '      - blueops_private'];
    }
    return ['    networks:', '      - blueops_public'];
  }
  if (component.zone === 'public') {
    if (hasPrivateTier) {
      return ['    networks:', '      - blueops_public', '      - blueops_private'];
    }
    return ['    networks:', '      - blueops_public'];
  }
  return ['    networks:', '      - blueops_private'];
}

function renderServiceBlock(component, blueprint, componentMap, hasPrivateTier, volumes) {
  const lines = [`  ${component.id}:`];
  const deps = resolveDependencies(component, blueprint, componentMap);

  if (component.kind === 'static_frontend') {
    const { context, dockerfile } = resolveComposeBuildPaths(component);
    const envVars = Array.isArray(component.config?.envVars) ? component.config.envVars : [];
    lines.push(
      '    build:',
      `      context: ${context}`,
      `      dockerfile: ${dockerfile}`
    );
    if (envVars.length > 0) {
      lines.push('      args:');
      for (const key of envVars) {
        const safeKey = assertSingleLineSafe(key, `${component.id}.envVars`);
        lines.push(`        ${safeKey}: "\${${safeKey}:-}"`);
      }
    }
    lines.push('    ports:', '      - "8080:80"', '    restart: unless-stopped');
    lines.push(...renderDependsOn(deps, componentMap));
    lines.push(...renderNetworks(component, hasPrivateTier, blueprint));
    return lines;
  }

  if (component.kind === 'api_service' || component.kind === 'background_worker') {
    const { context, dockerfile } = resolveComposeBuildPaths(component);
    const envVars = Array.isArray(component.config?.envVars) ? component.config.envVars : [];
    lines.push(
      '    build:',
      `      context: ${context}`,
      `      dockerfile: ${dockerfile}`,
      '    restart: unless-stopped'
    );
    if (component.kind === 'api_service' && component.zone === 'public') {
      const port = Number(component.config.port);
      lines.push('    ports:', `      - "\${PORT:-${port}}:${port}"`);
    }
    if (envVars.length > 0) {
      lines.push('    environment:');
      for (const key of envVars) {
        const safeKey = assertSingleLineSafe(key, `${component.id}.envVars`);
        lines.push(`      ${safeKey}: "\${${safeKey}:-}"`);
      }
    }
    lines.push(...renderDependsOn(deps, componentMap));
    lines.push(...renderNetworks(component, hasPrivateTier));
    return lines;
  }

  if (component.kind === 'postgres') {
    const version = assertSingleLineSafe(component.config.version, `${component.id}.config.version`);
    const volName = `pg_data_${component.id}`;
    volumes.add(volName);
    lines.push(
      `    image: postgres:${version}-alpine`,
      '    restart: unless-stopped',
      '    environment:',
      '      POSTGRES_USER: "${POSTGRES_USER:-postgres}"',
      '      POSTGRES_PASSWORD: "${POSTGRES_PASSWORD:-postgres}"',
      `      POSTGRES_DB: "\${POSTGRES_DB:-blueops}"`,
      '    volumes:',
      `      - ${volName}:/var/lib/postgresql/data`,
      '    healthcheck:',
      '      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-postgres} -d ${POSTGRES_DB:-blueops}"]',
      '      interval: 5s',
      '      timeout: 5s',
      '      retries: 5',
      ...renderNetworks(component, hasPrivateTier)
    );
    return lines;
  }

  if (component.kind === 'mysql') {
    const version = assertSingleLineSafe(component.config.version, `${component.id}.config.version`);
    const volName = `mysql_data_${component.id}`;
    volumes.add(volName);
    lines.push(
      `    image: mysql:${version}`,
      '    restart: unless-stopped',
      '    environment:',
      '      MYSQL_ROOT_PASSWORD: "${MYSQL_ROOT_PASSWORD:-mysqlroot}"',
      '      MYSQL_DATABASE: "${MYSQL_DATABASE:-blueops}"',
      '      MYSQL_USER: "${MYSQL_USER:-blueops}"',
      '      MYSQL_PASSWORD: "${MYSQL_PASSWORD:-mysqlpass}"',
      '    volumes:',
      `      - ${volName}:/var/lib/mysql`,
      '    healthcheck:',
      '      test: ["CMD", "mysqladmin", "ping", "-h", "localhost"]',
      '      interval: 5s',
      '      timeout: 5s',
      '      retries: 5',
      ...renderNetworks(component, hasPrivateTier)
    );
    return lines;
  }

  if (component.kind === 'mongodb') {
    const version = assertSingleLineSafe(component.config.version, `${component.id}.config.version`);
    const persist = Boolean(component.config?.persistence?.enabled);
    lines.push(
      `    image: mongo:${version}`,
      '    restart: unless-stopped',
      '    environment:',
      '      MONGO_INITDB_ROOT_USERNAME: "${MONGO_INITDB_ROOT_USERNAME:-mongo}"',
      '      MONGO_INITDB_ROOT_PASSWORD: "${MONGO_INITDB_ROOT_PASSWORD:-mongopass}"'
    );
    if (persist) {
      const volName = `mongo_data_${component.id}`;
      volumes.add(volName);
      lines.push('    volumes:', `      - ${volName}:/data/db`);
    }
    lines.push(
      '    healthcheck:',
      '      test: ["CMD", "mongosh", "--eval", "db.adminCommand(\'ping\')"]',
      '      interval: 10s',
      '      timeout: 5s',
      '      retries: 5',
      ...renderNetworks(component, hasPrivateTier)
    );
    return lines;
  }

  if (component.kind === 'redis') {
    const persist = Boolean(component.config?.persistence?.enabled);
    lines.push(
      '    image: redis:7-alpine',
      '    restart: unless-stopped'
    );
    if (persist) {
      const volName = `redis_data_${component.id}`;
      volumes.add(volName);
      lines.push(
        '    command: ["redis-server", "--appendonly", "yes"]',
        '    volumes:',
        `      - ${volName}:/data`
      );
    }
    lines.push(
      '    healthcheck:',
      '      test: ["CMD", "redis-cli", "ping"]',
      '      interval: 5s',
      '      timeout: 3s',
      '      retries: 5',
      ...renderNetworks(component, hasPrivateTier)
    );
    return lines;
  }

  if (component.kind === 'queue') {
    lines.push(
      '    image: rabbitmq:3-alpine',
      '    restart: unless-stopped',
      '    healthcheck:',
      '      test: ["CMD", "rabbitmq-diagnostics", "-q", "ping"]',
      '      interval: 10s',
      '      timeout: 5s',
      '      retries: 5',
      ...renderNetworks(component, hasPrivateTier)
    );
    return lines;
  }

  if (component.kind === 'storage_bucket') {
    const volName = `minio_data_${component.id}`;
    volumes.add(volName);
    lines.push(
      '    image: minio/minio:latest',
      '    command: ["server", "/data"]',
      '    restart: unless-stopped',
      '    environment:',
      '      MINIO_ROOT_USER: "${MINIO_ROOT_USER:-minioadmin}"',
      '      MINIO_ROOT_PASSWORD: "${MINIO_ROOT_PASSWORD:-minioadmin}"',
      '    volumes:',
      `      - ${volName}:/data`,
      ...renderNetworks(component, hasPrivateTier)
    );
    return lines;
  }

  throw new Error(`Unsupported component kind '${component.kind}' for Docker Compose`);
}

function renderDockerCompose(blueprint, deployOrder) {
  const orderedComponents = deployOrder.components;
  const componentMap = new Map(orderedComponents.map((c) => [c.id, c]));
  const hasPrivateTier = orderedComponents.some((c) => c.zone === 'private');
  const hasPublicTier = orderedComponents.some((c) => c.zone === 'public');
  const volumes = new Set();

  const lines = [
    `# Generated by BlueOps (@blueops/generators) for ${blueprint.projectId} v${blueprint.version}`,
    'services:'
  ];

  for (const comp of orderedComponents) {
    lines.push(...renderServiceBlock(comp, blueprint, componentMap, hasPrivateTier, volumes));
  }

  lines.push('', 'networks:');
  if (hasPublicTier) {
    lines.push('  blueops_public:', '    driver: bridge');
  }
  if (hasPrivateTier) {
    lines.push('  blueops_private:', '    driver: bridge', '    internal: true');
  }

  if (volumes.size > 0) {
    lines.push('', 'volumes:');
    for (const vol of Array.from(volumes).sort()) {
      lines.push(`  ${vol}:`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

function renderEnvExample(blueprint) {
  const components = Array.isArray(blueprint.components) ? blueprint.components : [];
  const db = components.find((c) => c.kind === 'postgres');
  const mysql = components.find((c) => c.kind === 'mysql');
  const mongo = components.find((c) => c.kind === 'mongodb');
  const cache = components.find((c) => c.kind === 'redis');
  const queue = components.find((c) => c.kind === 'queue');
  const api = components.find((c) => c.kind === 'api_service');

  const lines = [
    `# Local environment variables for ${blueprint.projectId} (keep real .env strictly local)`,
    ''
  ];

  const seenKeys = new Set();
  const addKey = (key, defaultValue = '') => {
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    lines.push(`${key}=${defaultValue}`);
  };

  if (db) {
    addKey('POSTGRES_USER', 'postgres');
    addKey('POSTGRES_PASSWORD', 'change_me_local_only');
    addKey('POSTGRES_DB', 'blueops');
  }
  if (mysql) {
    addKey('MYSQL_ROOT_PASSWORD', 'change_me_local_only');
    addKey('MYSQL_DATABASE', 'blueops');
    addKey('MYSQL_USER', 'blueops');
    addKey('MYSQL_PASSWORD', 'change_me_local_only');
  }
  if (mongo) {
    addKey('MONGO_INITDB_ROOT_USERNAME', 'mongo');
    addKey('MONGO_INITDB_ROOT_PASSWORD', 'change_me_local_only');
  }

  for (const comp of components) {
    const envVars = comp.config?.envVars;
    if (!Array.isArray(envVars)) continue;
    for (const rawKey of envVars) {
      const key = assertSingleLineSafe(rawKey, `${comp.id}.envVars`);
      if (key === 'PORT' && comp.config?.port) {
        addKey('PORT', String(comp.config.port));
      } else if (key === 'NODE_ENV') {
        addKey('NODE_ENV', 'production');
      } else if (key === 'DATABASE_URL' && db) {
        addKey('DATABASE_URL', `postgresql://postgres:change_me_local_only@${db.id}:5432/blueops?schema=public`);
      } else if (key === 'DATABASE_URL' && mysql) {
        addKey('DATABASE_URL', `mysql://blueops:change_me_local_only@${mysql.id}:3306/blueops`);
      } else if (key === 'MONGODB_URI' && mongo) {
        addKey('MONGODB_URI', `mongodb://mongo:change_me_local_only@${mongo.id}:27017/blueops?authSource=admin`);
      } else if (key === 'REDIS_URL' && cache) {
        addKey('REDIS_URL', `redis://${cache.id}:6379`);
      } else if (key === 'QUEUE_URL' && queue) {
        addKey('QUEUE_URL', `amqp://${queue.id}:5672`);
      } else if (key === 'VITE_API_URL' && api) {
        addKey('VITE_API_URL', `http://localhost:${api.config?.port || 5000}`);
      } else {
        addKey(key, '');
      }
    }
  }

  lines.push('');
  return lines.join('\n');
}

function renderDockerignore() {
  return [
    'node_modules',
    '.git',
    '.env',
    '.env.*',
    '!.env.example',
    'dist',
    'build',
    '.terraform',
    '*.tfstate*',
    '*.log',
    '.DS_Store',
    ''
  ].join('\n');
}

module.exports = {
  renderDockerCompose,
  renderEnvExample,
  renderDockerignore
};
