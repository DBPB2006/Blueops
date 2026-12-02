import { validateBlueprint } from '@blueops/validator';

export const COMPONENT_CATALOG = [
  {
    kind: 'static_frontend',
    title: 'Web Frontend',
    category: 'Edge',
    shortCode: 'WEB',
    description: 'Static single-page web app served publicly to browsers.',
    defaultZone: 'public',
    allowedZones: ['public'],
    supportsReplicas: false,
    defaultReason: 'Serves the user interface in the browser.',
    createDefaultConfig: () => ({
      runtime: 'static',
      buildCommand: 'npm run build',
      outputDir: 'dist',
      envVars: [],
    }),
  },
  {
    kind: 'api_service',
    title: 'Backend API',
    category: 'Application',
    shortCode: 'API',
    description: 'HTTP API server handling application requests and business logic.',
    defaultZone: 'public',
    allowedZones: ['public', 'private'],
    supportsReplicas: true,
    defaultReplicas: { min: 1, max: 3 },
    defaultReason: 'Handles incoming requests and application logic.',
    createDefaultConfig: () => ({
      runtime: 'node20',
      port: 3000,
      healthPath: '/health',
      startCommand: 'npm start',
      envVars: [],
    }),
  },
  {
    kind: 'background_worker',
    title: 'Background Worker',
    category: 'Worker',
    shortCode: 'WRK',
    description: 'Private worker processing queued jobs and scheduled tasks.',
    defaultZone: 'private',
    allowedZones: ['private'],
    supportsReplicas: true,
    defaultReplicas: { min: 1, max: 2 },
    defaultReason: 'Processes asynchronous tasks outside the request path.',
    createDefaultConfig: () => ({
      runtime: 'node20',
      startCommand: 'node worker.js',
      envVars: [],
    }),
  },
  {
    kind: 'postgres',
    title: 'PostgreSQL Database',
    category: 'Data',
    shortCode: 'PG',
    description: 'Relational SQL database with automated backups.',
    defaultZone: 'private',
    allowedZones: ['private'],
    supportsReplicas: false,
    defaultReason: 'Stores structured relational application data.',
    createDefaultConfig: () => ({
      version: '16',
      backup: { enabled: true, retentionDays: 7 },
    }),
  },
  {
    kind: 'mysql',
    title: 'MySQL Database',
    category: 'Data',
    shortCode: 'SQL',
    description: 'Managed relational MySQL database with backup retention.',
    defaultZone: 'private',
    allowedZones: ['private'],
    supportsReplicas: false,
    defaultReason: 'Stores structured relational data in MySQL.',
    createDefaultConfig: () => ({
      version: '8.0',
      backup: { enabled: true, retentionDays: 7 },
    }),
  },
  {
    kind: 'mongodb',
    title: 'MongoDB Database',
    category: 'Data',
    shortCode: 'MDB',
    description: 'Document-oriented database with durable persistence.',
    defaultZone: 'private',
    allowedZones: ['private'],
    supportsReplicas: false,
    defaultReason: 'Stores flexible JSON documents.',
    createDefaultConfig: () => ({
      version: '7.0',
      persistence: { enabled: true },
    }),
  },
  {
    kind: 'redis',
    title: 'Redis Cache',
    category: 'Cache',
    shortCode: 'RDS',
    description: 'Fast in-memory cache and session store.',
    defaultZone: 'private',
    allowedZones: ['private'],
    supportsReplicas: false,
    defaultReason: 'Speeds up frequent reads and shares ephemeral state.',
    createDefaultConfig: () => ({
      persistence: { enabled: true },
    }),
  },
  {
    kind: 'queue',
    title: 'Message Queue',
    category: 'Messaging',
    shortCode: 'QUE',
    description: 'Durable work queue connecting producers and workers.',
    defaultZone: 'private',
    allowedZones: ['private'],
    supportsReplicas: false,
    defaultReason: 'Buffers asynchronous background work reliably.',
    createDefaultConfig: () => ({
      retentionSeconds: 345600,
    }),
  },
  {
    kind: 'storage_bucket',
    title: 'File Storage',
    category: 'Storage',
    shortCode: 'OBJ',
    description: 'Object storage for uploads, media, and static assets.',
    defaultZone: 'private',
    allowedZones: ['private', 'public'],
    supportsReplicas: false,
    defaultReason: 'Stores user uploads and large binary files.',
    createDefaultConfig: () => ({
      publicAccess: false,
    }),
  },
];

export const COMPONENT_META_BY_KIND = Object.fromEntries(
  COMPONENT_CATALOG.map((item) => [item.kind, item])
);

export const CONNECTION_PURPOSES = [
  { value: 'sends_requests', label: 'Sends Requests' },
  { value: 'reads_writes', label: 'Reads & Writes Data' },
  { value: 'caches', label: 'Caches Data' },
  { value: 'publishes_to', label: 'Publishes Events' },
  { value: 'consumes_from', label: 'Consumes Events' },
  { value: 'stores_objects', label: 'Stores Files' },
];

export const PURPOSE_LABEL_BY_VALUE = Object.fromEntries(
  CONNECTION_PURPOSES.map((p) => [p.value, p.label])
);

export const REQUIREMENT_OPTIONS = {
  availability: [
    { value: 'single_instance', label: 'Single Instance (Lower Cost)' },
    { value: 'survive_server_failure', label: 'Survive Server Failure (High Availability)' },
  ],
  budget: [
    { value: 'low', label: 'Low Budget' },
    { value: 'moderate', label: 'Balanced / Moderate' },
    { value: 'unconstrained', label: 'Performance First' },
  ],
  expectedUsers: [
    { value: 'low', label: 'Low Traffic' },
    { value: 'moderate', label: 'Growing / Moderate' },
    { value: 'high', label: 'High Traffic' },
  ],
  security: [
    { value: 'standard', label: 'Standard Protection' },
    { value: 'strict', label: 'Strict Isolation' },
  ],
};

export function createStarterBlueprint(projectId = 'project', version = 1) {
  return {
    projectId,
    version,
    name: 'Web Application Blueprint',
    strategy: 'static_plus_api',
    requirements: {
      availability: 'single_instance',
      budget: 'low',
      expectedUsers: 'low',
      security: 'standard',
    },
    components: [
      {
        id: 'api-1',
        kind: 'api_service',
        label: 'Main Backend API',
        zone: 'public',
        reason: 'Serves application endpoints and business logic.',
        dependsOn: ['postgres-1'],
        replicas: { min: 1, max: 2 },
        config: {
          runtime: 'node20',
          port: 3000,
          healthPath: '/health',
          startCommand: 'npm start',
          envVars: ['DATABASE_URL'],
        },
      },
      {
        id: 'postgres-1',
        kind: 'postgres',
        label: 'Primary Database',
        zone: 'private',
        reason: 'Stores persistent relational records.',
        dependsOn: [],
        config: {
          version: '16',
          backup: { enabled: true, retentionDays: 7 },
        },
      },
    ],
    connections: [
      {
        id: 'conn-api-postgres',
        from: 'api-1',
        to: 'postgres-1',
        purpose: 'reads_writes',
        reason: 'Persists application records.',
      },
    ],
  };
}

export function createDefaultComponent(kind, existingComponents = []) {
  const meta = COMPONENT_META_BY_KIND[kind];
  if (!meta) {
    throw new Error(`Unsupported component kind: ${kind}`);
  }

  const baseSlug = kind.replace(/[^a-z0-9]+/g, '-');
  const existingIds = new Set(existingComponents.map((c) => c.id));
  let counter = 1;
  while (existingIds.has(`${baseSlug}-${counter}`.slice(0, 32))) {
    counter += 1;
  }
  const id = `${baseSlug}-${counter}`.slice(0, 32);

  const component = {
    id,
    kind,
    label: counter === 1 ? meta.title : `${meta.title} ${counter}`,
    zone: meta.defaultZone,
    reason: meta.defaultReason,
    dependsOn: [],
    config: meta.createDefaultConfig(),
  };

  if (meta.supportsReplicas) {
    component.replicas = { ...meta.defaultReplicas };
  }

  return component;
}

export function inferConnectionPurpose(sourceComponent, targetComponent) {
  const targetKind = targetComponent?.kind;
  const sourceKind = sourceComponent?.kind;

  if (targetKind === 'redis') return 'caches';
  if (targetKind === 'queue') return 'publishes_to';
  if (sourceKind === 'background_worker' && targetKind === 'queue') return 'consumes_from';
  if (targetKind === 'storage_bucket') return 'stores_objects';
  if (targetKind === 'postgres' || targetKind === 'mysql' || targetKind === 'mongodb') {
    return 'reads_writes';
  }
  return 'sends_requests';
}

export function createDefaultLayout(definition) {
  const components = Array.isArray(definition?.components) ? definition.components : [];
  const columns = {
    edge: [],
    app: [],
    data: [],
  };

  for (const comp of components) {
    if (comp.kind === 'static_frontend') {
      columns.edge.push(comp);
    } else if (comp.kind === 'api_service' || comp.kind === 'background_worker') {
      columns.app.push(comp);
    } else {
      columns.data.push(comp);
    }
  }

  const nodes = {};
  const placeColumn = (list, x) => {
    const startY = 120;
    const gapY = 210;
    list.forEach((comp, idx) => {
      nodes[comp.id] = { x, y: startY + idx * gapY };
    });
  };

  placeColumn(columns.edge, 80);
  placeColumn(columns.app, columns.edge.length > 0 ? 440 : 140);
  placeColumn(
    columns.data,
    columns.edge.length > 0 ? 820 : columns.app.length > 0 ? 520 : 140
  );

  return {
    nodes,
    viewport: { x: 40, y: 20, zoom: 0.9 },
  };
}

export function blueprintToFlow(definition, layout, validationResult) {
  if (!definition) {
    return { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  }

  const fallbackLayout = createDefaultLayout(definition);
  const nodePositions = layout?.nodes || {};
  const issues = Array.isArray(validationResult?.issues) ? validationResult.issues : [];

  const issuesByComponent = new Map();
  const issuesByConnection = new Map();
  for (const issue of issues) {
    if (issue.target?.type === 'component') {
      const list = issuesByComponent.get(issue.target.id) || [];
      list.push(issue);
      issuesByComponent.set(issue.target.id, list);
    } else if (issue.target?.type === 'connection') {
      const list = issuesByConnection.get(issue.target.id) || [];
      list.push(issue);
      issuesByConnection.set(issue.target.id, list);
    }
  }

  const nodes = (definition.components || []).map((comp) => {
    const pos = nodePositions[comp.id] || fallbackLayout.nodes[comp.id] || { x: 120, y: 120 };
    const meta = COMPONENT_META_BY_KIND[comp.kind] || {
      title: comp.kind,
      shortCode: 'CMP',
      category: 'Component',
    };
    const compIssues = issuesByComponent.get(comp.id) || [];

    return {
      id: comp.id,
      type: 'blueprintNode',
      position: { x: pos.x, y: pos.y },
      data: {
        component: comp,
        meta,
        issues: compIssues,
        errorCount: compIssues.filter((i) => i.severity === 'error').length,
        warningCount: compIssues.filter((i) => i.severity === 'warning').length,
      },
    };
  });

  const edges = (definition.connections || []).map((conn) => {
    const connIssues = issuesByConnection.get(conn.id) || [];
    return {
      id: conn.id,
      source: conn.from,
      target: conn.to,
      type: 'blueprintEdge',
      data: {
        connection: conn,
        purposeLabel: PURPOSE_LABEL_BY_VALUE[conn.purpose] || conn.purpose,
        issues: connIssues,
      },
    };
  });

  return {
    nodes,
    edges,
    viewport: layout?.viewport || fallbackLayout.viewport,
  };
}

export function normalizeLayoutForDefinition(definition, currentLayout) {
  const fallback = createDefaultLayout(definition);
  const nextNodes = {};
  for (const comp of definition?.components || []) {
    nextNodes[comp.id] = currentLayout?.nodes?.[comp.id] || fallback.nodes[comp.id] || { x: 120, y: 120 };
  }
  return {
    nodes: nextNodes,
    viewport: currentLayout?.viewport || fallback.viewport,
  };
}

function deepMergeObjects(target, patch) {
  const result = { ...target };
  for (const [key, value] of Object.entries(patch || {})) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      result[key] &&
      typeof result[key] === 'object' &&
      !Array.isArray(result[key])
    ) {
      result[key] = deepMergeObjects(result[key], value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

export function applyValidationPatch(definition, issue) {
  if (!definition || !issue?.fix?.patch || !issue?.target) {
    return definition;
  }

  const { type, id } = issue.target;
  const patch = issue.fix.patch;

  if (type === 'component') {
    return {
      ...definition,
      components: (definition.components || []).map((comp) =>
        comp.id === id ? deepMergeObjects(comp, patch) : comp
      ),
    };
  }

  if (type === 'connection') {
    return {
      ...definition,
      connections: (definition.connections || []).map((conn) =>
        conn.id === id ? deepMergeObjects(conn, patch) : conn
      ),
    };
  }

  if (type === 'blueprint') {
    return deepMergeObjects(definition, patch);
  }

  return definition;
}

export function runClientValidation(definition) {
  if (!definition) {
    return {
      valid: false,
      errorCount: 0,
      warningCount: 0,
      infoCount: 0,
      errors: [],
      warnings: [],
      infos: [],
      issues: [],
    };
  }
  return validateBlueprint(definition);
}
