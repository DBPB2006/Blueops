const { BlueprintSchema, RequirementsSchema } = require('@blueops/schema');
const { CAPABILITY_CATALOG, getAllowedStrategies } = require('@blueops/validator');
const ValidationService = require('./ValidationService');
const ApiError = require('../utils/ApiError');

const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const FALLBACK_GEMINI_MODELS = Object.freeze([
  'gemini-3-flash-preview',
  'gemini-flash-latest'
]);
const GEMINI_TIMEOUT_MS = 15000;

const DB_ENV_KEY_BY_KIND = Object.freeze({
  postgres: 'DATABASE_URL',
  mysql: 'DATABASE_URL',
  mongodb: 'MONGODB_URI',
  redis: 'REDIS_URL',
  queue: 'QUEUE_URL',
  storage_bucket: 'S3_BUCKET'
});

function sanitizeId(raw, fallback = 'comp') {
  const cleaned = String(raw || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || fallback;
}

function formatServiceDisplayName(svc) {
  const raw = String(svc?.id || '').trim();
  const genericNames = new Set(['service', 'app', 'unknown', 'api', 'backend', 'frontend', 'web', 'worker']);

  if (raw && !genericNames.has(raw.toLowerCase())) {
    const words = raw
      .replace(/[-_]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
    if (words.length > 0) {
      return words.join(' ').slice(0, 60);
    }
  }

  if (svc?.role === 'static_frontend') {
    return svc?.framework ? `Web Frontend (${svc.framework})` : 'Web Frontend';
  }
  if (svc?.role === 'background_worker') {
    return svc?.framework ? `Background Worker (${svc.framework})` : 'Background Worker';
  }
  if (raw.toLowerCase() === 'backend') return 'Backend Server';
  if (raw.toLowerCase() === 'api') return 'Main API Server';
  return svc?.framework ? `App Server (${svc.framework})` : 'App Server';
}

function extractJsonText(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

function createGeminiProvider({
  fetchImpl = globalThis.fetch,
  getApiKey = () => process.env.GEMINI_API_KEY,
  getModel = () => process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  timeoutMs = GEMINI_TIMEOUT_MS
} = {}) {
  async function generateJson(systemPrompt, userPayload) {
    const apiKey = typeof getApiKey === 'function' ? getApiKey() : getApiKey;
    if (!apiKey || typeof fetchImpl !== 'function') {
      return { ok: false, reason: 'no_api_key', data: null };
    }

    const primaryModel = typeof getModel === 'function' ? getModel() : getModel;
    const candidateModels = Array.from(
      new Set([primaryModel, ...FALLBACK_GEMINI_MODELS].filter(Boolean))
    );

    let lastReason = 'request_failed';
    for (const model of candidateModels) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent`;

      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: systemPrompt }]
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: JSON.stringify(userPayload) }]
              }
            ],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json'
            }
          }),
          signal: AbortSignal.timeout(timeoutMs)
        });

        if (!response.ok) {
          lastReason = `http_${response.status}`;
          if (response.status === 404 || response.status === 429 || response.status === 503) {
            continue;
          }
          return { ok: false, reason: lastReason, data: null };
        }

        const payload = await response.json();
        const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
        const parsed = extractJsonText(text);
        if (!parsed || typeof parsed !== 'object') {
          return { ok: false, reason: 'invalid_json', data: null };
        }

        return { ok: true, provider: 'gemini', model, data: parsed };
      } catch {
        lastReason = 'request_failed';
      }
    }

    return { ok: false, reason: lastReason, data: null };
  }

  return { generateJson };
}

function scoreStrategyHeuristic(entry, analysisResult, requirements) {
  const services = Array.isArray(analysisResult?.services) ? analysisResult.services : [];
  const hasFrontend = services.some((s) => s.role === 'static_frontend');
  const hasApi = services.some((s) => s.role === 'api_service' || s.role === 'fullstack');
  const isHa = requirements?.availability === 'survive_server_failure';

  if (entry.id === 'containers_behind_lb' && (isHa || requirements?.expectedUsers === 'high')) {
    return 100;
  }
  if (entry.id === 'static_plus_api' && hasFrontend && hasApi) {
    return 95;
  }
  if (entry.id === 'single_container' && !isHa && services.length <= 1) {
    return 90;
  }
  if (entry.id === 'static_plus_api') return 75;
  if (entry.id === 'containers_behind_lb') return 70;
  return 60;
}

function buildHeuristicStrategies(analysisResult, requirements) {
  const allowed = getAllowedStrategies(requirements);
  const scored = allowed
    .map((entry) => ({
      entry,
      score: scoreStrategyHeuristic(entry, analysisResult, requirements)
    }))
    .sort((a, b) => b.score - a.score);

  const strategies = scored.map(({ entry }, idx) => {
    const pros = [];
    const tradeoffs = [];
    if (entry.id === 'single_container') {
      pros.push('Lowest monthly AWS cost');
      pros.push('Simple single-server setup');
      tradeoffs.push('Brief pause during updates or restarts');
    } else if (entry.id === 'static_plus_api') {
      pros.push('Clean separation between your website and backend');
      pros.push('Supports low-cost or private backend setups');
      tradeoffs.push('A bit more setup than a single server');
    } else if (entry.id === 'containers_behind_lb') {
      pros.push('Stays online during updates and server failures');
      pros.push('Automatically handles traffic spikes with a shared web address');
      tradeoffs.push('Higher baseline cost (load balancer + at least 2 copies)');
    }

    return {
      id: entry.id,
      label: entry.label,
      description: entry.description,
      recommended: idx === 0,
      requiresLoadBalancer: entry.requiresLoadBalancer,
      replicaBounds: { min: entry.minReplicas, max: entry.maxReplicas },
      pros,
      tradeoffs
    };
  });

  return {
    recommendedStrategyId: strategies[0]?.id || null,
    strategies
  };
}

function interpretRequirementsHeuristic(description = '', answers = {}, analysisResult = null) {
  const text = String(description || '').toLowerCase();
  const explicit = answers && typeof answers === 'object' ? answers : {};

  let availability = explicit.availability;
  const inferred = {};

  if (!availability) {
    if (
      /zero downtime|high availability|no downtime|survive|failover|redundant|production critical|mission critical/.test(
        text
      )
    ) {
      availability = 'survive_server_failure';
      inferred.availability = 'Inferred zero-downtime / failover requirement from description';
    } else if (/hobby|prototype|mvp|downtime is ok|single instance|cheap|dev|test/.test(text)) {
      availability = 'single_instance';
      inferred.availability = 'Inferred single-instance tolerance from description';
    } else {
      availability = 'single_instance';
      inferred.availability = 'Needs explicit confirmation (single_instance vs survive_server_failure)';
    }
  }

  let budget = explicit.budget;
  if (!budget) {
    if (/unlimited|unconstrained|no budget|enterprise|scale at all costs/.test(text)) {
      budget = 'unconstrained';
      inferred.budget = 'Inferred unconstrained budget from description';
    } else if (/moderate|balanced|startup|reasonable|mid/.test(text)) {
      budget = 'moderate';
      inferred.budget = 'Inferred moderate budget from description';
    } else {
      budget = 'low';
      inferred.budget = 'Needs explicit confirmation (low, moderate, or unconstrained)';
    }
  }

  let expectedUsers = explicit.expectedUsers;
  if (!expectedUsers) {
    if (/high traffic|thousands|10k|100k|viral|heavy load|large scale/.test(text)) {
      expectedUsers = 'high';
      inferred.expectedUsers = 'Inferred high user traffic from description';
    } else if (/hundreds|growing|moderate traffic|steady/.test(text)) {
      expectedUsers = 'moderate';
      inferred.expectedUsers = 'Inferred moderate user traffic from description';
    } else {
      expectedUsers = 'low';
      inferred.expectedUsers = 'Needs explicit confirmation (low, moderate, or high)';
    }
  }

  let security = explicit.security;
  if (!security) {
    if (/strict|hipaa|pci|soc2|fintech|compliance|sensitive|encrypted|hardened/.test(text)) {
      security = 'strict';
      inferred.security = 'Inferred strict security posture from description';
    } else {
      security = 'standard';
      inferred.security = 'Needs explicit confirmation (standard vs strict)';
    }
  }

  const requirements = RequirementsSchema.parse({
    availability,
    budget,
    expectedUsers,
    security
  });

  const tensions = [];
  if (requirements.availability === 'survive_server_failure' && requirements.budget === 'low') {
    tensions.push({
      code: 'TENSION_HA_VS_LOW_BUDGET',
      message:
        'Staying online through server failures needs at least 2 backup copies and a shared web address, which costs more than a minimal low-budget setup.'
    });
  }
  if (requirements.expectedUsers === 'high' && requirements.budget === 'low') {
    tensions.push({
      code: 'TENSION_HIGH_TRAFFIC_VS_LOW_BUDGET',
      message:
        'High traffic on a low budget limits server power and extra database backups. Consider switching Monthly Budget to Balanced / Moderate.'
    });
  }

  const deps = Array.isArray(analysisResult?.dependencies) ? analysisResult.dependencies : [];
  const databaseQuestions = [];
  for (const dep of deps) {
    if (dep.kind === 'postgres' || dep.kind === 'mysql' || dep.kind === 'mongodb') {
      const envKey = DB_ENV_KEY_BY_KIND[dep.kind];
      const recommendedMode =
        dep.kind === 'mongodb' && requirements.budget !== 'unconstrained'
          ? 'external'
          : 'provision_aws';

      if (dep.kind === 'mongodb' && requirements.budget !== 'unconstrained') {
        tensions.push({
          code: 'TENSION_MONGODB_BUDGET_GUARD',
          message:
            'Hosting MongoDB directly inside AWS starts around $200/month. Keep "I Already Have One" selected (e.g. MongoDB Atlas) to stay on a low budget, or switch Monthly Budget to Performance First.'
        });
      }

      databaseQuestions.push({
        kind: dep.kind,
        question: `We found a ${dep.kind} database in your code. Would you like BlueOps to create one on AWS, or connect a database you already host elsewhere (like MongoDB Atlas, Neon, or Supabase) using ${envKey}?`,
        options: ['provision_aws', 'external'],
        recommended: recommendedMode,
        envKey
      });
    }
  }

  return {
    requirements,
    confirmationRequired: Object.keys(inferred),
    inferredReasons: inferred,
    tensions,
    databaseQuestions
  };
}

function buildDeterministicBlueprint({
  projectId,
  projectName,
  version = 1,
  analysisResult,
  requirements,
  strategy,
  externalDatabases = []
}) {
  const req = RequirementsSchema.parse(requirements);
  const allowedStrategies = getAllowedStrategies(req);
  const chosenStrategy =
    strategy && CAPABILITY_CATALOG[strategy] ? strategy : allowedStrategies[0]?.id || 'static_plus_api';
  const catalogEntry = CAPABILITY_CATALOG[chosenStrategy] || CAPABILITY_CATALOG.static_plus_api;

  const isHa = req.availability === 'survive_server_failure';
  const defaultMinReplicas = Math.max(isHa ? 2 : 1, catalogEntry.minReplicas);
  const defaultMaxReplicas = Math.max(defaultMinReplicas, Math.min(catalogEntry.maxReplicas, isHa ? 4 : 2));

  const externalSet = new Set(externalDatabases);
  if (req.budget !== 'unconstrained') {
    // Respect AWS DocumentDB cost guard automatically unless user has unconstrained budget
    externalSet.add('mongodb');
  }

  const services = Array.isArray(analysisResult?.services) ? analysisResult.services : [];
  const deps = Array.isArray(analysisResult?.dependencies) ? analysisResult.dependencies : [];

  const components = [];
  const connections = [];
  const usedIds = new Set();

  const hasFrontendService = services.some((s) => s.role === 'static_frontend');
  const frontendIds = [];
  const apiIds = [];
  const workerIds = [];

  for (const svc of services) {
    const id = sanitizeId(svc.id, 'service');
    if (usedIds.has(id)) continue;
    usedIds.add(id);

    const displayName = formatServiceDisplayName(svc);

    if (svc.role === 'static_frontend') {
      frontendIds.push(id);
      components.push({
        id,
        kind: 'static_frontend',
        label: displayName,
        zone: 'public',
        reason: `Serves the ${displayName} user interface to visitors.`,
        dependsOn: [],
        config: {
          runtime: 'static',
          ...(svc.rootDir && svc.rootDir !== '.' ? { rootDir: svc.rootDir } : {}),
          buildCommand: svc.buildCommand || 'npm run build',
          outputDir: svc.outputDir || 'dist',
          envVars: svc.envVarKeys || []
        }
      });
    } else if (svc.role === 'background_worker') {
      workerIds.push(id);
      components.push({
        id,
        kind: 'background_worker',
        label: displayName,
        zone: 'private',
        reason: `Runs background tasks for ${displayName} privately.`,
        dependsOn: [],
        replicas: { min: defaultMinReplicas, max: defaultMaxReplicas },
        config: {
          runtime: svc.runtime || 'node20',
          ...(svc.rootDir && svc.rootDir !== '.' ? { rootDir: svc.rootDir } : {}),
          ...(svc.buildCommand ? { buildCommand: svc.buildCommand } : {}),
          startCommand: svc.startCommand || 'npm start',
          envVars: svc.envVarKeys || []
        }
      });
    } else {
      // api_service, fullstack, or unknown fallback -> api_service
      apiIds.push(id);
      const apiZone =
        hasFrontendService && chosenStrategy !== 'single_container' ? 'private' : 'public';
      components.push({
        id,
        kind: 'api_service',
        label: displayName,
        zone: apiZone,
        reason:
          apiZone === 'private'
            ? `Handles requests for ${displayName} privately behind your web app.`
            : `Handles web requests for ${displayName}${svc.port ? ` on port ${svc.port}` : ''}.`,
        dependsOn: [],
        replicas: { min: defaultMinReplicas, max: defaultMaxReplicas },
        config: {
          runtime: svc.runtime === 'static' ? 'node20' : svc.runtime || 'node20',
          ...(svc.rootDir && svc.rootDir !== '.' ? { rootDir: svc.rootDir } : {}),
          port: svc.port || 3000,
          healthPath: svc.healthPath || '/health',
          ...(svc.buildCommand ? { buildCommand: svc.buildCommand } : {}),
          startCommand: svc.startCommand || 'npm start',
          envVars: svc.envVarKeys || []
        }
      });
    }
  }

  // Fallback component if scanner detected 0 services
  if (components.length === 0) {
    apiIds.push('api');
    usedIds.add('api');
    components.push({
      id: 'api',
      kind: 'api_service',
      label: 'Application Service',
      zone: 'public',
      reason: 'Default application service generated because no manifest was auto-detected.',
      dependsOn: [],
      replicas: { min: defaultMinReplicas, max: defaultMaxReplicas },
      config: {
        runtime: 'node20',
        port: 3000,
        healthPath: '/health',
        startCommand: 'npm start',
        envVars: []
      }
    });
  }

  // Wire frontend -> primary API connections
  if (frontendIds.length > 0 && apiIds.length > 0) {
    const primaryApiId = apiIds[0];
    for (const feId of frontendIds) {
      connections.push({
        id: sanitizeId(`conn_${feId}_${primaryApiId}`),
        from: feId,
        to: primaryApiId,
        purpose: 'sends_requests'
      });
      const feComp = components.find((c) => c.id === feId);
      if (feComp && !feComp.dependsOn.includes(primaryApiId)) {
        feComp.dependsOn.push(primaryApiId);
      }
    }
  }

  // Add detected infrastructure dependencies (skipping externalized databases)
  const dbBackupEnabled = req.security === 'strict' || isHa;
  const infraIds = [];

  for (const dep of deps) {
    if (dep.kind === 'other') continue;

    if (externalSet.has(dep.kind)) {
      const envKey = DB_ENV_KEY_BY_KIND[dep.kind];
      if (envKey) {
        for (const comp of components) {
          if (comp.kind === 'api_service' || comp.kind === 'background_worker') {
            if (!comp.config.envVars.includes(envKey)) {
              comp.config.envVars.push(envKey);
            }
          }
        }
      }
      continue;
    }

    const depId = sanitizeId(
      dep.kind === 'postgres' || dep.kind === 'mysql' || dep.kind === 'mongodb'
        ? 'db'
        : dep.kind === 'redis'
        ? 'cache'
        : dep.kind === 'storage_bucket'
        ? 'storage'
        : dep.kind
    );
    if (usedIds.has(depId)) continue;
    usedIds.add(depId);

    if (dep.kind === 'postgres') {
      infraIds.push({ id: depId, purpose: 'reads_writes' });
      components.push({
        id: depId,
        kind: 'postgres',
        label: 'PostgreSQL Database',
        zone: 'private',
        reason: 'Stores your app data privately with automatic backups.',
        dependsOn: [],
        config: {
          version: '15',
          backup: { enabled: dbBackupEnabled, retentionDays: 7 }
        }
      });
    } else if (dep.kind === 'mysql') {
      infraIds.push({ id: depId, purpose: 'reads_writes' });
      components.push({
        id: depId,
        kind: 'mysql',
        label: 'MySQL Database',
        zone: 'private',
        reason: 'Stores your app data privately with automatic backups.',
        dependsOn: [],
        config: {
          version: '8.0',
          backup: { enabled: dbBackupEnabled, retentionDays: 7 }
        }
      });
    } else if (dep.kind === 'mongodb') {
      infraIds.push({ id: depId, purpose: 'reads_writes' });
      components.push({
        id: depId,
        kind: 'mongodb',
        label: 'MongoDB Database',
        zone: 'private',
        reason: 'Stores your app documents privately.',
        dependsOn: [],
        config: {
          version: '5.0',
          persistence: { enabled: true }
        }
      });
    } else if (dep.kind === 'redis') {
      infraIds.push({ id: depId, purpose: 'caches' });
      components.push({
        id: depId,
        kind: 'redis',
        label: 'Redis Cache',
        zone: 'private',
        reason: 'Speeds up frequent data lookups privately.',
        dependsOn: [],
        config: {
          persistence: { enabled: isHa }
        }
      });
    } else if (dep.kind === 'queue') {
      infraIds.push({ id: depId, purpose: 'publishes_to' });
      components.push({
        id: depId,
        kind: 'queue',
        label: 'Message Queue',
        zone: 'private',
        reason: 'Holds background tasks until workers process them.',
        dependsOn: [],
        config: {
          retentionSeconds: 345600
        }
      });
    } else if (dep.kind === 'storage_bucket') {
      infraIds.push({ id: depId, purpose: 'stores_objects' });
      components.push({
        id: depId,
        kind: 'storage_bucket',
        label: 'File Storage',
        zone: 'private',
        reason: 'Stores user uploads and media files privately.',
        dependsOn: [],
        config: {
          publicAccess: false
        }
      });
    }
  }

  for (const infra of infraIds) {
    for (const apiId of apiIds) {
      connections.push({
        id: sanitizeId(`conn_${apiId}_${infra.id}`),
        from: apiId,
        to: infra.id,
        purpose: infra.purpose
      });
      const apiComp = components.find((c) => c.id === apiId);
      if (apiComp && !apiComp.dependsOn.includes(infra.id)) {
        apiComp.dependsOn.push(infra.id);
      }
    }
    for (const workerId of workerIds) {
      const purpose = infra.purpose === 'publishes_to' ? 'consumes_from' : infra.purpose;
      connections.push({
        id: sanitizeId(`conn_${workerId}_${infra.id}`),
        from: workerId,
        to: infra.id,
        purpose
      });
      const workerComp = components.find((c) => c.id === workerId);
      if (workerComp && !workerComp.dependsOn.includes(infra.id)) {
        workerComp.dependsOn.push(infra.id);
      }
    }
  }

  return BlueprintSchema.parse({
    projectId,
    version,
    name: String(projectName || 'BlueOps Blueprint').slice(0, 100),
    strategy: chosenStrategy,
    requirements: req,
    components,
    connections,
    targets: ['docker', 'terraform-aws']
  });
}

const DISALLOWED_STRATEGY_JARGON_REGEX =
  /\b(vercel|netlify|heroku|railway|fly\.io|cloudflare\s+pages|serverless|aws\s+lambda|lambda|cloudfront|s3\/cloudfront|s3\s+bucket|ecs|fargate|eks|kubernetes|k8s|rds|elasticache|alb|vpc|render\.com|(?:on|like|via|to|or)\s+render)\b/i;

function containsDisallowedStrategyJargon(text) {
  return typeof text === 'string' && DISALLOWED_STRATEGY_JARGON_REGEX.test(text);
}

function createAiService({
  provider = createGeminiProvider(),
  validator = ValidationService
} = {}) {
  async function recommendStrategies({ analysisResult, requirements } = {}) {
    const allowed = getAllowedStrategies(requirements);
    if (allowed.length === 0) {
      throw new ApiError(422, 'No deployment strategies in CAPABILITY_CATALOG match these requirements');
    }

    const fallback = buildHeuristicStrategies(analysisResult, requirements);

    const aiResult = await provider.generateJson(
      'You are BlueOps Architecture Advisor. BlueOps deploys containerized applications directly to the user\'s own cloud account via deterministic Docker and Infrastructure-as-Code templates — NEVER to third-party PaaS or serverless hosts. Given a static AnalysisResult and allowed strategies from CAPABILITY_CATALOG, return JSON { "recommendedStrategyId": string, "notesByStrategy": { [id]: { "summary": string, "pros": string[], "tradeoffs": string[] } } }. Only reference strategy IDs from allowedStrategies. Write plain-language descriptions aligned with each strategy\'s label and description; NEVER mention third-party PaaS platforms (such as Vercel, Netlify, Heroku, Render, Railway), NEVER mention serverless or Lambda, and NEVER use raw cloud service names (such as S3, CloudFront, ECS, Fargate, ALB, VPC, RDS, or Kubernetes).',
      {
        analysisResult,
        requirements: requirements || null,
        allowedStrategies: allowed.map((s) => ({
          id: s.id,
          label: s.label,
          description: s.description,
          requiresLoadBalancer: s.requiresLoadBalancer,
          minReplicas: s.minReplicas,
          maxReplicas: s.maxReplicas
        }))
      }
    );

    if (!aiResult.ok || !aiResult.data) {
      return {
        provider: 'heuristic',
        ...fallback
      };
    }

    const allowedIds = new Set(allowed.map((s) => s.id));
    const recId = allowedIds.has(aiResult.data.recommendedStrategyId)
      ? aiResult.data.recommendedStrategyId
      : fallback.recommendedStrategyId;

    const notes = aiResult.data.notesByStrategy || {};
    const strategies = fallback.strategies.map((s) => {
      const aiNote = notes[s.id];
      const safeSummary =
        typeof aiNote?.summary === 'string' &&
        aiNote.summary.trim() &&
        !containsDisallowedStrategyJargon(aiNote.summary)
          ? aiNote.summary.trim()
          : null;
      const safePros = Array.isArray(aiNote?.pros)
        ? aiNote.pros
            .map((p) => String(p).trim())
            .filter((p) => p && !containsDisallowedStrategyJargon(p))
            .slice(0, 4)
        : [];
      const safeTradeoffs = Array.isArray(aiNote?.tradeoffs)
        ? aiNote.tradeoffs
            .map((t) => String(t).trim())
            .filter((t) => t && !containsDisallowedStrategyJargon(t))
            .slice(0, 4)
        : [];

      return {
        ...s,
        recommended: s.id === recId,
        ...(safeSummary ? { description: safeSummary } : {}),
        ...(safePros.length > 0 ? { pros: safePros } : {}),
        ...(safeTradeoffs.length > 0 ? { tradeoffs: safeTradeoffs } : {})
      };
    });

    return {
      provider: aiResult.provider,
      recommendedStrategyId: recId,
      strategies
    };
  }

  async function interpretRequirements({ description = '', answers = {}, analysisResult = null } = {}) {
    const base = interpretRequirementsHeuristic(description, answers, analysisResult);

    if (!description || !String(description).trim()) {
      return {
        provider: 'heuristic',
        ...base
      };
    }

    const aiResult = await provider.generateJson(
      'You are BlueOps Requirements Translator. Map plain-language operational needs into exact enum values: availability ("single_instance"|"survive_server_failure"), budget ("low"|"moderate"|"unconstrained"), expectedUsers ("low"|"moderate"|"high"), security ("standard"|"strict"). Explicit user answers in `answers` MUST NOT be overridden. Return JSON { "requirements": { availability, budget, expectedUsers, security }, "summary": string }.',
      {
        description,
        answers,
        detectedDependencies: analysisResult?.dependencies?.map((d) => d.kind) || []
      }
    );

    if (!aiResult.ok || !aiResult.data?.requirements) {
      return {
        provider: 'heuristic',
        ...base
      };
    }

    const merged = {
      availability: answers.availability || aiResult.data.requirements.availability,
      budget: answers.budget || aiResult.data.requirements.budget,
      expectedUsers: answers.expectedUsers || aiResult.data.requirements.expectedUsers,
      security: answers.security || aiResult.data.requirements.security
    };

    const parsed = RequirementsSchema.safeParse(merged);
    if (!parsed.success) {
      return {
        provider: 'heuristic',
        ...base
      };
    }

    const recomputed = interpretRequirementsHeuristic(description, parsed.data, analysisResult);
    return {
      provider: aiResult.provider,
      ...recomputed,
      confirmationRequired: ['availability', 'budget', 'expectedUsers', 'security'].filter(
        (field) => !answers[field]
      ),
      ...(typeof aiResult.data.summary === 'string' ? { summary: aiResult.data.summary.trim() } : {})
    };
  }

  async function proposeBlueprint({
    projectId,
    projectName,
    version = 1,
    analysisResult = null,
    requirements,
    strategy,
    externalDatabases = []
  }) {
    const reqCheck = RequirementsSchema.safeParse(requirements);
    if (!reqCheck.success) {
      throw new ApiError(
        400,
        'Requirements must specify availability, budget, expectedUsers, and security',
        reqCheck.error.issues
      );
    }

    if (strategy && !CAPABILITY_CATALOG[strategy]) {
      throw new ApiError(400, `Unknown deployment strategy '${strategy}'`);
    }

    const deterministic = buildDeterministicBlueprint({
      projectId,
      projectName,
      version,
      analysisResult,
      requirements: reqCheck.data,
      strategy,
      externalDatabases
    });

    let candidate = deterministic;
    let usedProvider = 'heuristic';

    const aiResult = await provider.generateJson(
      'You are BlueOps Blueprint Architect. Keep each component\'s specific service name (for example Auth Service, Gateway Service, Memories Service) and write short, plain-language `labels` and `reasons` without cloud or DevOps jargon, without changing component IDs, kinds, zones, ports, or adding unapproved resources. Return JSON { "name"?: string, "reasons"?: { [componentId]: string }, "labels"?: { [componentId]: string } }.',
      {
        blueprint: deterministic,
        analysisSummary: analysisResult
          ? {
              isMonorepo: analysisResult.isMonorepo,
              services: analysisResult.services.map((s) => ({
                id: s.id,
                role: s.role,
                framework: s.framework
              })),
              dependencies: analysisResult.dependencies.map((d) => d.kind)
            }
          : null
      }
    );

    if (aiResult.ok && aiResult.data) {
      const enhanced = structuredClone(deterministic);
      if (typeof aiResult.data.name === 'string' && aiResult.data.name.trim()) {
        enhanced.name = aiResult.data.name.trim().slice(0, 100);
      }
      const reasons = aiResult.data.reasons || {};
      const labels = aiResult.data.labels || {};
      for (const comp of enhanced.components) {
        if (typeof reasons[comp.id] === 'string' && reasons[comp.id].trim()) {
          comp.reason = reasons[comp.id].trim().slice(0, 300);
        }
        if (typeof labels[comp.id] === 'string' && labels[comp.id].trim()) {
          comp.label = labels[comp.id].trim().slice(0, 60);
        }
      }

      const aiSchemaCheck = BlueprintSchema.safeParse(enhanced);
      if (aiSchemaCheck.success) {
        const aiValidation = validator.validate(aiSchemaCheck.data);
        if (aiValidation.valid) {
          candidate = aiSchemaCheck.data;
          usedProvider = aiResult.provider;
        }
      }
    }

    const validation = validator.validate(candidate);
    if (!validation.valid) {
      throw new ApiError(
        422,
        'Proposed Blueprint failed deterministic validation',
        validation
      );
    }

    return {
      provider: usedProvider,
      blueprint: candidate,
      validation
    };
  }

  return {
    recommendStrategies,
    interpretRequirements,
    proposeBlueprint
  };
}

const defaultAiService = createAiService();

module.exports = {
  ...defaultAiService,
  createAiService,
  createGeminiProvider,
  buildDeterministicBlueprint,
  interpretRequirementsHeuristic
};
