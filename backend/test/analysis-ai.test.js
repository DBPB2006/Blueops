const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');

const { AnalysisResultSchema, BlueprintSchema } = require('@blueops/schema');
const {
  createIngestionService,
  validateGitRepoUrl,
  validateBranch
} = require('../src/services/IngestionService');
const { createStaticScannerService } = require('../src/services/StaticScannerService');
const { createAiService, createGeminiProvider } = require('../src/services/AiService');
const { createBlueprintService } = require('../src/services/BlueprintService');
const { createAnalysisController } = require('../src/controllers/analysisController');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

describe('IngestionService - Git URL & Zip Archive Safety', () => {
  it('blocks SSRF, local/private IPs, embedded credentials, and unsafe Git branch flags', async () => {
    await assert.rejects(
      () => validateGitRepoUrl('file:///etc/passwd'),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => validateGitRepoUrl('http://localhost/org/repo'),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => validateGitRepoUrl('http://127.0.0.1/org/repo'),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => validateGitRepoUrl('https://token:secret@github.com/org/repo'),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () =>
        validateGitRepoUrl('https://evil.example.com/repo.git', {
          lookup: async () => [{ address: '10.0.0.5', family: 4 }]
        }),
      (err) => err.statusCode === 400
    );
    assert.throws(
      () => validateBranch('--upload-pack=touch'),
      (err) => err.statusCode === 400
    );

    const safe = await validateGitRepoUrl('https://github.com/blueops/sample.git', {
      lookup: async () => [{ address: '140.82.121.4', family: 4 }]
    });
    assert.equal(safe, 'https://github.com/blueops/sample.git');
  });

  it('runs shallow git clone with shell:false and cleans up temp directory', async () => {
    let observedArgs = null;
    let observedOpts = null;
    let capturedDir = null;

    const ingestion = createIngestionService({
      lookup: async () => [{ address: '140.82.121.4', family: 4 }],
      execGit: async (bin, args, opts) => {
        assert.equal(bin, 'git');
        observedArgs = args;
        observedOpts = opts;
        const targetDir = args[args.length - 1];
        fs.mkdirSync(path.join(targetDir, '.git'), { recursive: true });
        fs.writeFileSync(path.join(targetDir, 'package.json'), '{"name":"demo"}');
      }
    });

    const out = await ingestion.withGitRepo(
      'https://github.com/blueops/demo.git',
      { branch: 'main' },
      (scanDir, sourceMeta) => {
        capturedDir = scanDir;
        assert.equal(sourceMeta.type, 'git');
        assert.equal(sourceMeta.branch, 'main');
        assert.equal(fs.existsSync(path.join(scanDir, '.git')), false);
        assert.equal(fs.existsSync(path.join(scanDir, 'package.json')), true);
        return 'ok';
      }
    );

    assert.equal(out, 'ok');
    assert.equal(observedOpts.shell, false);
    assert.deepEqual(observedArgs.slice(0, 6), [
      'clone',
      '--depth',
      '1',
      '--single-branch',
      '--branch',
      'main'
    ]);
    assert.equal(fs.existsSync(capturedDir), false);
  });

  it('rejects zip-slip traversal and zip-bomb size limits, and skips node_modules cleanly', async () => {
    const ingestion = createIngestionService({ maxExtractedBytes: 1024 });

    // Zip-slip entry crafted via raw header mutation
    const evilZip = new AdmZip();
    evilZip.addFile('safe.txt', Buffer.from('ok'));
    evilZip.getEntries()[0].entryName = '../../evil.txt';

    await assert.rejects(
      () => ingestion.withZipArchive(evilZip.toBuffer(), { originalName: 'evil.zip' }, () => {}),
      (err) => err.statusCode === 400
    );

    // Zip bomb (> 1024 bytes)
    const bigZip = new AdmZip();
    bigZip.addFile('large.txt', Buffer.alloc(2048, 'a'));

    await assert.rejects(
      () => ingestion.withZipArchive(bigZip.toBuffer(), { originalName: 'big.zip' }, () => {}),
      (err) => err.statusCode === 413
    );

    // Normal zip with top-level folder and node_modules skipped
    const okZip = new AdmZip();
    okZip.addFile('my-app/package.json', Buffer.from('{"name":"my-app"}'));
    okZip.addFile('my-app/node_modules/huge-pkg/index.js', Buffer.alloc(5000, 'x'));

    const res = await ingestion.withZipArchive(
      okZip.toBuffer(),
      { originalName: 'my-app.zip' },
      (scanDir, sourceMeta, ctx) => {
        assert.equal(sourceMeta.type, 'zip');
        assert.equal(fs.existsSync(path.join(scanDir, 'package.json')), true);
        assert.equal(fs.existsSync(path.join(scanDir, 'node_modules')), false);
        assert.ok(ctx.warnings.some((w) => w.includes('node_modules')));
        return 'scanned';
      }
    );
    assert.equal(res, 'scanned');
  });
});

describe('StaticScannerService - Multi-File Pure Node Analysis', () => {
  it('scans a React+Vite + Express+Prisma monorepo without reading secret values', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blueops-scan-'));
    try {
      fs.writeFileSync(
        path.join(tmpRoot, 'package.json'),
        JSON.stringify({ name: 'monorepo', private: true, workspaces: ['frontend', 'backend'] })
      );
      fs.writeFileSync(path.join(tmpRoot, 'package-lock.json'), '{}');

      // Frontend
      fs.mkdirSync(path.join(tmpRoot, 'frontend', 'src'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, 'frontend', 'package.json'),
        JSON.stringify({
          name: 'web',
          scripts: { build: 'vite build' },
          dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
          devDependencies: { vite: '^6.0.0' }
        })
      );
      fs.writeFileSync(
        path.join(tmpRoot, 'frontend', 'src', 'api.js'),
        'export const BASE = import.meta.env.VITE_API_URL;'
      );

      // Backend
      fs.mkdirSync(path.join(tmpRoot, 'backend', 'src'), { recursive: true });
      fs.mkdirSync(path.join(tmpRoot, 'backend', 'prisma'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, 'backend', 'package.json'),
        JSON.stringify({
          name: 'api',
          main: 'src/server.js',
          scripts: { start: 'node src/server.js' },
          dependencies: { express: '^4.21.0', '@prisma/client': '^6.0.0', ioredis: '^5.4.0' }
        })
      );
      fs.writeFileSync(
        path.join(tmpRoot, 'backend', 'src', 'server.js'),
        [
          'const express = require("express");',
          'const app = express();',
          'app.get("/api/health", (req, res) => res.json({ ok: true }));',
          'const port = process.env.PORT || 5000;',
          'app.listen(port);'
        ].join('\n')
      );
      fs.writeFileSync(
        path.join(tmpRoot, 'backend', '.env'),
        'JWT_SECRET=super_secret_do_not_leak\nDATABASE_URL=postgres://u:p@host/db\n'
      );
      fs.writeFileSync(
        path.join(tmpRoot, 'backend', 'prisma', 'schema.prisma'),
        'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n'
      );

      const scanner = createStaticScannerService();
      const result = scanner.scanDirectory(
        tmpRoot,
        { type: 'local', location: tmpRoot },
        { projectId: 'proj_1' }
      );

      assert.equal(AnalysisResultSchema.safeParse(result).success, true);
      assert.equal(result.isMonorepo, true);
      assert.equal(result.services.length, 2);

      const fe = result.services.find((s) => s.role === 'static_frontend');
      assert.ok(fe);
      assert.equal(fe.framework, 'react-vite');
      assert.equal(fe.outputDir, 'dist');
      assert.ok(fe.envVarKeys.includes('VITE_API_URL'));

      const api = result.services.find((s) => s.role === 'api_service');
      assert.ok(api);
      assert.equal(api.framework, 'express');
      assert.equal(api.port, 5000);
      assert.equal(api.healthPath, '/api/health');
      assert.ok(api.envVarKeys.includes('JWT_SECRET'));
      assert.equal(JSON.stringify(result).includes('super_secret_do_not_leak'), false);

      assert.ok(result.dependencies.some((d) => d.kind === 'postgres' && d.confidence === 'high'));
      assert.ok(result.dependencies.some((d) => d.kind === 'redis' && d.confidence === 'high'));
      assert.ok(result.warnings.some((w) => w.includes('.env')));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('AiService - Strategies, Requirements & Validator-Gated Blueprint Proposals', () => {
  const sampleAnalysis = {
    schemaVersion: 1,
    source: { type: 'git', location: 'https://github.com/blueops/sample' },
    isMonorepo: true,
    services: [
      {
        id: 'web',
        role: 'static_frontend',
        rootDir: 'frontend',
        runtime: 'static',
        framework: 'react-vite',
        packageManager: 'npm',
        buildCommand: 'npm run build',
        outputDir: 'dist',
        envVarKeys: ['VITE_API_URL'],
        hasDockerfile: false,
        confidence: 'high',
        evidence: [{ file: 'frontend/package.json', signal: 'dependency:vite' }]
      },
      {
        id: 'api',
        role: 'api_service',
        rootDir: 'backend',
        runtime: 'node20',
        framework: 'express',
        packageManager: 'npm',
        startCommand: 'npm start',
        port: 5000,
        healthPath: '/api/health',
        envVarKeys: ['JWT_SECRET', 'MONGODB_URI'],
        hasDockerfile: false,
        confidence: 'high',
        evidence: [{ file: 'backend/package.json', signal: 'dependency:express' }]
      }
    ],
    dependencies: [
      {
        kind: 'mongodb',
        confidence: 'high',
        evidence: [{ file: 'backend/package.json', signal: 'dependency:mongoose/mongodb' }]
      }
    ],
    hasDockerCompose: false,
    warnings: []
  };

  it('filters strategies via CAPABILITY_CATALOG and flags external DB & budget tensions', async () => {
    const ai = createAiService({
      provider: createGeminiProvider({ getApiKey: () => '' })
    });

    const stratRes = await ai.recommendStrategies({
      analysisResult: sampleAnalysis,
      requirements: {
        availability: 'survive_server_failure',
        budget: 'moderate',
        expectedUsers: 'moderate',
        security: 'strict'
      }
    });

    assert.equal(stratRes.provider, 'heuristic');
    assert.equal(
      stratRes.strategies.some((s) => s.id === 'single_container'),
      false
    );
    assert.ok(stratRes.strategies.some((s) => s.id === 'containers_behind_lb'));

    const reqRes = await ai.interpretRequirements({
      description: 'Production critical app that needs zero downtime on a low budget',
      analysisResult: sampleAnalysis
    });

    assert.equal(reqRes.requirements.availability, 'survive_server_failure');
    assert.ok(reqRes.confirmationRequired.includes('budget'));
    assert.ok(reqRes.tensions.some((t) => t.code === 'TENSION_HA_VS_LOW_BUDGET'));
    assert.ok(reqRes.tensions.some((t) => t.code === 'TENSION_MONGODB_BUDGET_GUARD'));
    assert.equal(reqRes.databaseQuestions[0].kind, 'mongodb');
    assert.equal(reqRes.databaseQuestions[0].recommended, 'external');
  });

  it('proposes a validated Blueprint with external MongoDB Atlas wired via MONGODB_URI', async () => {
    const ai = createAiService({
      provider: createGeminiProvider({ getApiKey: () => '' })
    });

    const proposed = await ai.proposeBlueprint({
      projectId: 'proj_1',
      projectName: 'MERN Store',
      version: 1,
      analysisResult: sampleAnalysis,
      requirements: {
        availability: 'survive_server_failure',
        budget: 'low',
        expectedUsers: 'moderate',
        security: 'strict'
      },
      strategy: 'containers_behind_lb',
      externalDatabases: ['mongodb']
    });

    assert.equal(BlueprintSchema.safeParse(proposed.blueprint).success, true);
    assert.equal(proposed.validation.valid, true);
    assert.equal(proposed.validation.errorCount, 0);
    assert.equal(
      proposed.blueprint.components.some((c) => c.kind === 'mongodb'),
      false
    );
    const apiComp = proposed.blueprint.components.find((c) => c.kind === 'api_service');
    assert.ok(apiComp.replicas.min >= 2);
    assert.ok(apiComp.config.envVars.includes('MONGODB_URI'));
  });

  it('uses distinct service names from the repo instead of generic API labels', async () => {
    const ai = createAiService({
      provider: createGeminiProvider({ getApiKey: () => '' })
    });

    const multiServiceAnalysis = AnalysisResultSchema.parse({
      source: { type: 'git', location: 'https://github.com/demo/microservices.git' },
      isMonorepo: true,
      services: [
        {
          id: 'auth-service',
          role: 'api_service',
          rootDir: 'auth-service',
          runtime: 'node20',
          framework: 'express',
          packageManager: 'npm',
          port: 3001,
          startCommand: 'npm start',
          envVarKeys: ['JWT_SECRET'],
          hasDockerfile: false,
          confidence: 'high',
          evidence: [{ file: 'auth-service/package.json', signal: 'dependency:express' }]
        },
        {
          id: 'gateway-service',
          role: 'api_service',
          rootDir: 'gateway-service',
          runtime: 'node20',
          framework: 'express',
          packageManager: 'npm',
          port: 3090,
          startCommand: 'npm start',
          envVarKeys: [],
          hasDockerfile: false,
          confidence: 'high',
          evidence: [{ file: 'gateway-service/package.json', signal: 'dependency:express' }]
        }
      ],
      dependencies: [],
      warnings: []
    });

    const proposed = await ai.proposeBlueprint({
      projectId: 'proj_multi',
      projectName: 'Microservices',
      version: 1,
      analysisResult: multiServiceAnalysis,
      requirements: {
        availability: 'single_instance',
        budget: 'low',
        expectedUsers: 'low',
        security: 'standard'
      },
      strategy: 'static_plus_api'
    });

    const labels = proposed.blueprint.components.map((c) => c.label);
    assert.deepEqual(labels, ['Auth Service', 'Gateway Service']);
  });

  it('uses Gemini provider when configured and safely falls back on invalid Gemini JSON', async () => {
    const providerOk = createGeminiProvider({
      getApiKey: () => 'fake-test-key',
      fetchImpl: async () => ({
        ok: true,
        async json() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        name: 'Gemini Refined Store',
                        reasons: { api: 'Stateless Express API behind ALB' }
                      })
                    }
                  ]
                }
              }
            ]
          };
        }
      })
    });

    const aiWithGemini = createAiService({ provider: providerOk });
    const res = await aiWithGemini.proposeBlueprint({
      projectId: 'proj_1',
      projectName: 'Fallback Name',
      analysisResult: sampleAnalysis,
      requirements: {
        availability: 'single_instance',
        budget: 'low',
        expectedUsers: 'low',
        security: 'standard'
      },
      strategy: 'static_plus_api',
      externalDatabases: ['mongodb']
    });

    assert.equal(res.provider, 'gemini');
    assert.equal(res.blueprint.name, 'Gemini Refined Store');
    assert.equal(
      res.blueprint.components.find((c) => c.id === 'api').reason,
      'Stateless Express API behind ALB'
    );

    const providerBroken = createGeminiProvider({
      getApiKey: () => 'fake-test-key',
      fetchImpl: async () => ({ ok: false, status: 500 })
    });
    const aiFallback = createAiService({ provider: providerBroken });
    const fallbackRes = await aiFallback.proposeBlueprint({
      projectId: 'proj_1',
      projectName: 'Fallback Name',
      analysisResult: sampleAnalysis,
      requirements: {
        availability: 'single_instance',
        budget: 'low',
        expectedUsers: 'low',
        security: 'standard'
      },
      strategy: 'static_plus_api',
      externalDatabases: ['mongodb']
    });

    assert.equal(fallbackRes.provider, 'heuristic');
    assert.equal(fallbackRes.validation.valid, true);
  });

  it('strips third-party PaaS, serverless, and cloud jargon from AI strategy recommendations', async () => {
    const mockProvider = {
      async generateJson() {
        return {
          ok: true,
          provider: 'gemini',
          data: {
            recommendedStrategyId: 'static_plus_api',
            notesByStrategy: {
              static_plus_api: {
                summary:
                  'Deploy the React frontend to a static hosting service (like S3/CloudFront or Vercel) and the Express backend to a managed container or serverless platform.',
                pros: ['Easy Vercel previews', 'Separates frontend and backend cleanly'],
                tradeoffs: ['CloudFront cache invalidation needed', 'Slightly more setup than one server']
              }
            }
          }
        };
      }
    };

    const ai = createAiService({ provider: mockProvider });
    const res = await ai.recommendStrategies({
      analysisResult: sampleAnalysis,
      requirements: {
        availability: 'single_instance',
        budget: 'low',
        expectedUsers: 'low',
        security: 'standard'
      }
    });

    const staticPlusApi = res.strategies.find((s) => s.id === 'static_plus_api');
    assert.ok(staticPlusApi);
    assert.equal(staticPlusApi.recommended, true);
    assert.doesNotMatch(staticPlusApi.description, /vercel|cloudfront|serverless|s3/i);
    assert.match(staticPlusApi.description, /website and backend server/i);
    assert.deepEqual(staticPlusApi.pros, ['Separates frontend and backend cleanly']);
    assert.deepEqual(staticPlusApi.tradeoffs, ['Slightly more setup than one server']);
  });
});

describe('AnalysisController - Ownership & End-to-End Proposal Persistence', () => {
  it('enforces project ownership and persists analysis + proposed blueprint draft', async () => {
    let seq = 1;
    const projects = [{ id: 'proj_1', ownerId: 'user_alice', name: 'Demo App', repoUrl: null }];
    const analysisResults = [];
    const blueprintVersions = [];

    const db = {
      project: {
        async findUnique({ where }) {
          return projects.find((p) => p.id === where.id) || null;
        }
      },
      analysisResult: {
        async create({ data }) {
          const row = { id: `ana_${seq++}`, ...structuredClone(data), createdAt: new Date() };
          analysisResults.push(row);
          return structuredClone(row);
        },
        async findFirst({ where }) {
          return (
            analysisResults
              .filter((r) => r.projectId === where.projectId)
              .sort((a, b) => b.createdAt - a.createdAt)[0] || null
          );
        },
        async findMany({ where }) {
          return analysisResults.filter((r) => r.projectId === where.projectId);
        }
      },
      blueprintVersion: {
        async findFirst({ where }) {
          return blueprintVersions.filter((b) => b.projectId === where.projectId).at(-1) || null;
        },
        async create({ data }) {
          const row = { id: `bpv_${seq++}`, ...structuredClone(data), createdAt: new Date() };
          blueprintVersions.push(row);
          return structuredClone(row);
        }
      },
      async $transaction(fn) {
        return fn({ blueprintVersion: this.blueprintVersion });
      }
    };

    const ingestionService = createIngestionService({
      lookup: async () => [{ address: '140.82.121.4', family: 4 }],
      execGit: async (_bin, args) => {
        const targetDir = args[args.length - 1];
        fs.mkdirSync(path.join(targetDir, 'src'), { recursive: true });
        fs.writeFileSync(
          path.join(targetDir, 'package.json'),
          JSON.stringify({
            name: 'demo-api',
            main: 'src/index.js',
            dependencies: { express: '^4.21.0', pg: '^8.12.0' }
          })
        );
        fs.writeFileSync(path.join(targetDir, 'src', 'index.js'), 'app.listen(4000);');
      }
    });

    const controller = createAnalysisController({
      db,
      ingestionService,
      aiService: createAiService({ provider: createGeminiProvider({ getApiKey: () => '' }) }),
      blueprintService: createBlueprintService({ db })
    });

    // Non-owner blocked (403)
    await assert.rejects(
      () =>
        controller.analyzeRepository(
          {
            user: { id: 'user_bob' },
            params: { projectId: 'proj_1' },
            body: { repoUrl: 'https://github.com/blueops/demo' }
          },
          createMockRes()
        ),
      (err) => err.statusCode === 403
    );

    // Owner analyzes Git repo
    const analyzeRes = createMockRes();
    await controller.analyzeRepository(
      {
        user: { id: 'user_alice' },
        params: { projectId: 'proj_1' },
        body: { repoUrl: 'https://github.com/blueops/demo' }
      },
      analyzeRes
    );
    assert.equal(analyzeRes.statusCode, 201);
    assert.equal(analyzeRes.body.data.sourceType, 'git');
    assert.equal(analyzeRes.body.data.result.services[0].port, 4000);

    // Owner proposes blueprint and saves v1 draft
    const proposeRes = createMockRes();
    await controller.proposeBlueprint(
      {
        user: { id: 'user_alice' },
        params: { projectId: 'proj_1' },
        body: {
          strategy: 'single_container',
          requirements: {
            availability: 'single_instance',
            budget: 'low',
            expectedUsers: 'low',
            security: 'standard'
          }
        }
      },
      proposeRes
    );

    assert.equal(proposeRes.statusCode, 201);
    assert.equal(proposeRes.body.data.revision.version, 1);
    assert.equal(proposeRes.body.data.validation.valid, true);
    assert.ok(proposeRes.body.data.blueprint.components.some((c) => c.kind === 'postgres'));
  });
});
