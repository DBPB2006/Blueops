const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  BlueprintSchema,
  AnalysisResultSchema,
  ExecutionJobSchema,
  PlanSummarySchema,
  RUNNER_COMMAND_ALLOWLIST,
  RunnerActionSchema
} = require('../src/index');
const { sampleFixture } = require('../fixtures');

describe('AnalysisResultSchema Contract Validation', () => {
  const validAnalysis = {
    projectId: 'proj_storefront_prod',
    source: {
      type: 'git',
      location: 'https://github.com/example/storefront.git',
      branch: 'main',
      scannedAt: '2026-11-29T14:00:00.000Z'
    },
    isMonorepo: true,
    services: [
      {
        id: 'web',
        role: 'static_frontend',
        rootDir: 'apps/web',
        runtime: 'static',
        framework: 'react',
        packageManager: 'npm',
        buildCommand: 'npm run build',
        outputDir: 'dist',
        envVarKeys: ['VITE_API_URL'],
        hasDockerfile: false,
        confidence: 'high',
        evidence: [
          { file: 'apps/web/package.json', signal: 'dependency:react' },
          { file: 'apps/web/package.json', signal: 'dependency:vite' }
        ]
      },
      {
        id: 'api',
        role: 'api_service',
        rootDir: 'apps/api',
        runtime: 'node20',
        framework: 'express',
        packageManager: 'npm',
        buildCommand: 'npm ci',
        startCommand: 'node server.js',
        port: 5000,
        healthPath: '/health',
        envVarKeys: ['PORT', 'DATABASE_URL', 'JWT_SECRET'],
        hasDockerfile: true,
        confidence: 'high',
        evidence: [
          { file: 'apps/api/package.json', signal: 'dependency:express' },
          { file: 'apps/api/Dockerfile', signal: 'file:Dockerfile' }
        ]
      }
    ],
    dependencies: [
      {
        kind: 'postgres',
        confidence: 'high',
        evidence: [
          { file: 'apps/api/package.json', signal: 'dependency:pg' }
        ]
      }
    ],
    hasDockerCompose: true,
    warnings: []
  };

  it('parses a valid monorepo static analysis result', () => {
    const res = AnalysisResultSchema.safeParse(validAnalysis);
    assert.equal(res.success, true);
    assert.equal(res.data.services.length, 2);
    assert.equal(res.data.dependencies[0].kind, 'postgres');
  });

  it('rejects duplicate detected service IDs', () => {
    const dup = {
      ...validAnalysis,
      services: [
        validAnalysis.services[0],
        { ...validAnalysis.services[1], id: 'web' }
      ]
    };
    const res = AnalysisResultSchema.safeParse(dup);
    assert.equal(res.success, false);
    assert.ok(res.error.issues.some((i) => i.message.includes('Duplicate detected service ID')));
  });

  it('rejects secret values inside envVarKeys (must be key names only)', () => {
    const leaked = {
      ...validAnalysis,
      services: [
        {
          ...validAnalysis.services[0],
          envVarKeys: ['DATABASE_URL=postgres://user:pass@host/db']
        }
      ]
    };
    const res = AnalysisResultSchema.safeParse(leaked);
    assert.equal(res.success, false);
  });

  it('requires at least one evidence item per detected service', () => {
    const noEvidence = {
      ...validAnalysis,
      services: [
        {
          ...validAnalysis.services[0],
          evidence: []
        }
      ]
    };
    const res = AnalysisResultSchema.safeParse(noEvidence);
    assert.equal(res.success, false);
  });
});

describe('ExecutionJobSchema & Allowlist Contract Validation', () => {
  const validJob = {
    jobId: 'job_01',
    projectId: 'proj_storefront_prod',
    blueprintVersionId: 'bpv_001',
    version: 1,
    target: 'terraform-aws',
    status: 'pending',
    artifacts: [
      {
        path: 'terraform/main.tf',
        role: 'execute',
        sha256: 'a'.repeat(64)
      },
      {
        path: 'docker/Dockerfile.api',
        role: 'deliver'
      }
    ],
    steps: [
      {
        id: 'step_init',
        action: 'terraform_init',
        workingDir: 'terraform',
        requiresConfirmation: false
      },
      {
        id: 'step_plan',
        action: 'terraform_plan',
        workingDir: 'terraform',
        requiresConfirmation: false
      },
      {
        id: 'step_apply',
        action: 'terraform_apply',
        workingDir: 'terraform',
        requiresConfirmation: true
      }
    ]
  };

  it('parses a valid ExecutionJob manifest', () => {
    const res = ExecutionJobSchema.safeParse(validJob);
    assert.equal(res.success, true);
    assert.equal(res.data.steps.length, 3);
    assert.equal(res.data.steps[2].requiresConfirmation, true);
  });

  it('keeps RUNNER_COMMAND_ALLOWLIST synchronized with RunnerActionSchema', () => {
    const actions = RunnerActionSchema.options;
    assert.deepEqual(Object.keys(RUNNER_COMMAND_ALLOWLIST).sort(), [...actions].sort());
    assert.equal(Object.isFrozen(RUNNER_COMMAND_ALLOWLIST), true);
  });

  it('rejects non-allowlisted shell commands or arbitrary binaries', () => {
    const badAction = {
      ...validJob,
      steps: [
        {
          id: 'step_evil',
          action: 'bash_exec',
          workingDir: 'terraform'
        }
      ]
    };
    const res = ExecutionJobSchema.safeParse(badAction);
    assert.equal(res.success, false);
  });

  it('rejects path traversal (..) in workingDir and artifact paths', () => {
    const traversalWorkingDir = {
      ...validJob,
      steps: [
        {
          id: 'step_init',
          action: 'terraform_init',
          workingDir: '../../etc'
        }
      ]
    };
    assert.equal(ExecutionJobSchema.safeParse(traversalWorkingDir).success, false);

    const absoluteArtifact = {
      ...validJob,
      artifacts: [
        { path: '/etc/passwd', role: 'execute' }
      ]
    };
    assert.equal(ExecutionJobSchema.safeParse(absoluteArtifact).success, false);
  });

  it('rejects shell metacharacters in step args', () => {
    const injectedArg = {
      ...validJob,
      steps: [
        {
          id: 'step_build',
          action: 'docker_build',
          workingDir: '.',
          args: {
            tag: 'api:latest && rm -rf /'
          }
        }
      ]
    };
    const res = ExecutionJobSchema.safeParse(injectedArg);
    assert.equal(res.success, false);
  });

  it('rejects duplicate step IDs and duplicate artifact paths', () => {
    const dupSteps = {
      ...validJob,
      steps: [
        validJob.steps[0],
        { ...validJob.steps[1], id: 'step_init' }
      ]
    };
    assert.equal(ExecutionJobSchema.safeParse(dupSteps).success, false);

    const dupArtifacts = {
      ...validJob,
      artifacts: [
        validJob.artifacts[0],
        { ...validJob.artifacts[0], role: 'deliver' }
      ]
    };
    assert.equal(ExecutionJobSchema.safeParse(dupArtifacts).success, false);
  });
});

describe('BlueprintSchema Strategy & Targets Alignment', () => {
  it('preserves optional strategy and targets while rejecting invalid targets', () => {
    const withMeta = {
      ...sampleFixture,
      strategy: 'containers_behind_lb',
      targets: ['docker', 'terraform-aws']
    };
    const ok = BlueprintSchema.safeParse(withMeta);
    assert.equal(ok.success, true);
    assert.equal(ok.data.strategy, 'containers_behind_lb');
    assert.deepEqual(ok.data.targets, ['docker', 'terraform-aws']);

    const badTarget = {
      ...sampleFixture,
      targets: ['gcp-cloud-run']
    };
    assert.equal(BlueprintSchema.safeParse(badTarget).success, false);
  });

  it('allows safe relative rootDir on compute components and rejects path traversal', () => {
    const withRootDir = structuredClone(sampleFixture);
    withRootDir.components[0].config.rootDir = 'frontend';
    withRootDir.components[1].config.rootDir = 'backend/api';
    assert.equal(BlueprintSchema.safeParse(withRootDir).success, true);

    const badRootDir = structuredClone(sampleFixture);
    badRootDir.components[0].config.rootDir = '../../etc';
    assert.equal(BlueprintSchema.safeParse(badRootDir).success, false);
  });

  it('validates PlanSummarySchema for parsed terraform plan diffs', () => {
    const plan = {
      create: [{ address: 'aws_vpc.main', type: 'aws_vpc', name: 'main', action: 'create' }],
      update: [],
      destroy: [],
      unchangedCount: 2,
      hasDestructiveChanges: false
    };
    const res = PlanSummarySchema.safeParse(plan);
    assert.equal(res.success, true);
    assert.equal(res.data.create.length, 1);
  });
});
