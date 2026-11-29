const { z } = require('zod');

/**
 * Analysis Result Schema
 * Canonical contract emitted by the pure Node.js static repository scanner
 * and consumed by the Strategy/Requirements AI step and Control Plane API.
 */

const ConfidenceSchema = z.enum(['high', 'medium', 'low']);

const EvidenceSchema = z.object({
  file: z.string().min(1, 'Evidence file path is required'),
  signal: z.string().min(1, 'Evidence signal is required')
});

const AnalysisSourceSchema = z.object({
  type: z.enum(['git', 'zip', 'local']),
  location: z.string().min(1, 'Source location is required'),
  branch: z.string().min(1).optional(),
  scannedAt: z.union([z.string().datetime(), z.date()]).optional()
});

const DetectedServiceRoleSchema = z.enum([
  'static_frontend',
  'api_service',
  'background_worker',
  'fullstack',
  'unknown'
]);

const PackageManagerSchema = z.enum([
  'npm',
  'pnpm',
  'yarn',
  'unknown'
]);

const DetectedServiceSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,32}$/, 'Service ID must be 1-32 alphanumeric characters with dashes or underscores'),
  role: DetectedServiceRoleSchema,
  rootDir: z.string().min(1, 'Service rootDir is required'),
  runtime: z.string().min(1, 'Runtime is required'),
  framework: z.string().min(1).optional(),
  packageManager: PackageManagerSchema.default('unknown'),
  buildCommand: z.string().optional(),
  startCommand: z.string().optional(),
  outputDir: z.string().optional(),
  port: z.number().int().min(1).max(65535).optional(),
  healthPath: z.string().startsWith('/', 'Health path must start with /').optional(),
  envVarKeys: z.array(
    z.string().regex(/^[A-Z0-9_]+$/, 'envVarKeys must contain only environment variable key names, never values')
  ).default([]),
  hasDockerfile: z.boolean().default(false),
  confidence: ConfidenceSchema,
  evidence: z.array(EvidenceSchema).min(1, 'At least one evidence item is required per detected service')
});

const DetectedDependencyKindSchema = z.enum([
  'postgres',
  'redis',
  'queue',
  'storage_bucket',
  'mysql',
  'mongodb',
  'other'
]);

const DetectedDependencySchema = z.object({
  kind: DetectedDependencyKindSchema,
  confidence: ConfidenceSchema,
  evidence: z.array(EvidenceSchema).min(1, 'At least one evidence item is required per detected dependency')
});

const AnalysisResultSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  projectId: z.string().min(1).optional(),
  source: AnalysisSourceSchema,
  isMonorepo: z.boolean().default(false),
  services: z.array(DetectedServiceSchema),
  dependencies: z.array(DetectedDependencySchema).default([]),
  hasDockerCompose: z.boolean().default(false),
  warnings: z.array(z.string()).default([])
}).superRefine((val, ctx) => {
  const seenIds = new Set();
  val.services.forEach((svc, idx) => {
    if (seenIds.has(svc.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate detected service ID '${svc.id}'`,
        path: ['services', idx, 'id']
      });
    }
    seenIds.add(svc.id);
  });
});

module.exports = {
  ConfidenceSchema,
  EvidenceSchema,
  AnalysisSourceSchema,
  DetectedServiceRoleSchema,
  PackageManagerSchema,
  DetectedServiceSchema,
  DetectedDependencyKindSchema,
  DetectedDependencySchema,
  AnalysisResultSchema
};
