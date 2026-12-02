const { z } = require('zod');

/**
 * Execution Job & Command Allowlist Contract
 * Defines the strict, tamper-resistant manifest dispatched from the Control Plane
 * to the local BlueOps Runner CLI.
 */

const SHELL_METACHAR_REGEX = /[;&|`$<>()\n\r\0]/;

function isSafeRelativePath(value) {
  if (!value || typeof value !== 'string') return false;
  if (value.startsWith('/') || value.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  if (SHELL_METACHAR_REGEX.test(value)) return false;
  const segments = value.replace(/\\/g, '/').split('/');
  return !segments.some((seg) => seg === '..');
}

const SafeRelativePathSchema = z.string()
  .min(1, 'Path is required')
  .refine(isSafeRelativePath, {
    message: 'Path must be relative without path traversal (..) or shell metacharacters'
  });

/**
 * Immutable allowlist of runner actions and their exact binary + fixed base arguments.
 * Runner implementations must execute binaries with shell: false using only this allowlist.
 */
const RUNNER_COMMAND_ALLOWLIST = Object.freeze({
  terraform_init: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['init', '-input=false'])
  }),
  terraform_validate: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['validate', '-no-color'])
  }),
  terraform_plan: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['plan', '-input=false', '-no-color', '-out=tfplan'])
  }),
  terraform_show_plan: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['show', '-json', 'tfplan'])
  }),
  terraform_apply: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['apply', '-input=false', '-no-color', '-auto-approve', 'tfplan'])
  }),
  terraform_apply_target: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['apply', '-input=false', '-no-color', '-auto-approve'])
  }),
  terraform_destroy: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['destroy', '-input=false', '-no-color', '-auto-approve'])
  }),
  terraform_output: Object.freeze({
    binary: 'terraform',
    fixedArgs: Object.freeze(['output', '-json'])
  }),
  docker_build: Object.freeze({
    binary: 'docker',
    fixedArgs: Object.freeze(['build'])
  }),
  docker_push: Object.freeze({
    binary: 'docker',
    fixedArgs: Object.freeze(['push'])
  }),
  docker_compose_up: Object.freeze({
    binary: 'docker',
    fixedArgs: Object.freeze(['compose', 'up', '-d'])
  }),
  docker_compose_down: Object.freeze({
    binary: 'docker',
    fixedArgs: Object.freeze(['compose', 'down'])
  }),
  aws_ecr_login: Object.freeze({
    binary: 'aws',
    fixedArgs: Object.freeze(['ecr', 'get-login-password'])
  })
});

const RunnerActionSchema = z.enum([
  'terraform_init',
  'terraform_validate',
  'terraform_plan',
  'terraform_show_plan',
  'terraform_apply',
  'terraform_apply_target',
  'terraform_destroy',
  'terraform_output',
  'docker_build',
  'docker_push',
  'docker_compose_up',
  'docker_compose_down',
  'aws_ecr_login'
]);

const ExecutionJobStatusSchema = z.enum([
  'pending',
  'claimed',
  'awaiting_confirmation',
  'running',
  'succeeded',
  'failed',
  'cancelled'
]);

const ExecutionJobTargetSchema = z.enum([
  'terraform-aws',
  'docker'
]);

const ArtifactRoleSchema = z.enum(['execute', 'deliver']);

const ExecutionJobArtifactSchema = z.object({
  path: SafeRelativePathSchema,
  role: ArtifactRoleSchema,
  sha256: z.string().regex(/^[a-f0-9]{64}$/, 'sha256 must be a 64-char lowercase hex digest').optional()
});

const SafeArgValueSchema = z.union([
  z.string().refine((val) => !SHELL_METACHAR_REGEX.test(val), {
    message: 'Argument string contains forbidden shell metacharacters'
  }),
  z.number().finite(),
  z.boolean()
]);

const ExecutionJobStepSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/, 'Step ID must be 1-40 lowercase alphanumeric characters with dashes or underscores'),
  action: RunnerActionSchema,
  workingDir: SafeRelativePathSchema.default('.'),
  requiresConfirmation: z.boolean().default(false),
  args: z.record(
    z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/, 'Arg key must be alphanumeric with dashes/underscores'),
    SafeArgValueSchema
  ).default({})
});

const ExecutionJobSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  jobId: z.string().min(1, 'Job ID is required'),
  projectId: z.string().min(1, 'Project ID is required'),
  blueprintVersionId: z.string().min(1, 'Blueprint version ID is required'),
  version: z.number().int().min(1, 'Blueprint version number must be >= 1'),
  target: ExecutionJobTargetSchema,
  status: ExecutionJobStatusSchema.default('pending'),
  artifacts: z.array(ExecutionJobArtifactSchema).min(1, 'Execution job must reference at least one artifact'),
  steps: z.array(ExecutionJobStepSchema).min(1, 'Execution job must contain at least one step'),
  createdAt: z.union([z.string(), z.date()]).optional()
}).superRefine((val, ctx) => {
  const seenStepIds = new Set();
  val.steps.forEach((step, idx) => {
    if (seenStepIds.has(step.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate execution step ID '${step.id}'`,
        path: ['steps', idx, 'id']
      });
    }
    seenStepIds.add(step.id);
  });

  const seenPaths = new Set();
  val.artifacts.forEach((art, idx) => {
    if (seenPaths.has(art.path)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Duplicate artifact path '${art.path}'`,
        path: ['artifacts', idx, 'path']
      });
    }
    seenPaths.add(art.path);
  });
});

const PlanResourceChangeSchema = z.object({
  address: z.string().min(1),
  type: z.string().min(1),
  name: z.string().min(1),
  action: z.enum(['create', 'update', 'replace', 'delete'])
});

const PlanSummarySchema = z.object({
  formatVersion: z.literal(1).default(1),
  create: z.array(PlanResourceChangeSchema).default([]),
  update: z.array(PlanResourceChangeSchema).default([]),
  destroy: z.array(PlanResourceChangeSchema).default([]),
  unchangedCount: z.number().int().min(0).default(0),
  hasDestructiveChanges: z.boolean().default(false)
});

const DeploymentEndpointSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).optional(),
  url: z.string().min(1),
  kind: z.string().optional()
});

const DeploymentOutputsSchema = z.object({
  primaryUrl: z.string().min(1).optional(),
  publicIp: z.string().min(1).optional(),
  albDnsName: z.string().min(1).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  endpoints: z.array(DeploymentEndpointSchema).default([]),
  note: z.string().optional()
});

module.exports = {
  RUNNER_COMMAND_ALLOWLIST,
  RunnerActionSchema,
  ExecutionJobStatusSchema,
  ExecutionJobTargetSchema,
  ArtifactRoleSchema,
  SafeRelativePathSchema,
  ExecutionJobArtifactSchema,
  ExecutionJobStepSchema,
  ExecutionJobSchema,
  PlanResourceChangeSchema,
  PlanSummarySchema,
  DeploymentEndpointSchema,
  DeploymentOutputsSchema,
  isSafeRelativePath
};
