const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { sampleFixture } = require('@blueops/schema/fixtures');
const { ExecutionJobSchema } = require('@blueops/schema');
const { validateBlueprint } = require('@blueops/validator');
const {
  createDefaultRegistry,
  createGeneratorRegistry,
  terraformAwsGenerator
} = require('../src/index');

function clone(obj) {
  return structuredClone(obj);
}

describe('@blueops/generators - Adaptive AWS Terraform Generator', () => {
  it('compiles sampleFixture deterministically with private RDS, ALB routing, autoscaling, and 0 NAT Gateways', () => {
    const registry = createGeneratorRegistry([terraformAwsGenerator]);
    const run1 = registry.generateForTarget('terraform-aws', sampleFixture);
    const run2 = registry.generateForTarget('terraform-aws', sampleFixture);

    assert.deepEqual(
      run1.files.map((f) => ({ path: f.path, role: f.role, sha256: f.sha256 })),
      run2.files.map((f) => ({ path: f.path, role: f.role, sha256: f.sha256 }))
    );

    const byPath = new Map(run1.files.map((f) => [f.path, f.content]));
    const network = byPath.get('terraform/network.tf');
    const alb = byPath.get('terraform/alb.tf');
    const ecs = byPath.get('terraform/ecs.tf');
    const rds = byPath.get('terraform/rds.tf');

    assert.ok(alb, 'ALB should be generated for multi-service HA sampleFixture');
    assert.ok(rds, 'RDS should be generated for postgres component');
    assert.equal(byPath.has('terraform/elasticache.tf'), false);
    assert.equal(byPath.has('terraform/sqs.tf'), false);

    // Private subnets created for RDS, but NO NAT Gateway since compute is public
    assert.match(network, /resource "aws_subnet" "private"/);
    assert.equal(/aws_nat_gateway/.test(network), false);

    // RDS is strictly private with 7-day backup and Secrets Manager DATABASE_URL
    assert.match(rds, /engine\s+= "postgres"/);
    assert.match(rds, /publicly_accessible\s+= false/);
    assert.match(rds, /backup_retention_period\s+= 7/);
    assert.match(rds, /aws_secretsmanager_secret/);

    // ECS reflects replicas min/max (2..4) and ALB path routing splits /api/* vs web
    assert.match(ecs, /desired_count\s+= 2/);
    assert.match(ecs, /max_capacity\s+= 4/);
    assert.match(alb, /\/api\/\*/);
    assert.match(alb, /name_prefix\s+= "api-"/);
    assert.match(alb, /create_before_destroy = true/);

    // Execution steps validate cleanly against ExecutionJobSchema and include ECR image push
    const jobCheck = ExecutionJobSchema.safeParse({
      jobId: 'job_test',
      projectId: sampleFixture.projectId,
      blueprintVersionId: 'bpv_1',
      version: 1,
      target: 'terraform-aws',
      artifacts: run1.files.map((f) => ({ path: f.path, role: f.role, sha256: f.sha256 })),
      steps: run1.steps
    });
    assert.equal(jobCheck.success, true);
    assert.ok(run1.steps.some((s) => s.action === 'aws_ecr_login'));
    assert.ok(run1.steps.some((s) => s.action === 'docker_push'));
    assert.equal(run1.steps.at(-1).action, 'terraform_apply');
    assert.equal(run1.steps.at(-1).requiresConfirmation, true);
  });

  it('omits private subnets, NAT Gateway, RDS, and ALB for a low-budget single-instance public API with external MongoDB Atlas', () => {
    const externalDbApiBp = {
      projectId: 'proj_external_mongo_api',
      version: 1,
      name: 'Stateless API + Atlas',
      targets: ['terraform-aws'],
      requirements: {
        availability: 'single_instance',
        budget: 'low',
        expectedUsers: 'low',
        security: 'strict'
      },
      components: [
        {
          id: 'api',
          kind: 'api_service',
          label: 'Node API',
          zone: 'public',
          replicas: { min: 1, max: 1 },
          config: {
            runtime: 'node20',
            port: 5000,
            healthPath: '/health',
            startCommand: 'node server.js',
            envVars: ['PORT', 'MONGODB_URI', 'JWT_SECRET']
          }
        }
      ],
      connections: []
    };

    const registry = createGeneratorRegistry([terraformAwsGenerator]);
    const { files } = registry.generateForTarget('terraform-aws', externalDbApiBp);
    const byPath = new Map(files.map((f) => [f.path, f.content]));

    const network = byPath.get('terraform/network.tf');
    const secrets = byPath.get('terraform/secrets.tf');
    const ecs = byPath.get('terraform/ecs.tf');

    // No private subnets, no NAT Gateway, no ALB, no RDS
    assert.equal(/aws_subnet" "private"/.test(network), false);
    assert.equal(/aws_nat_gateway/.test(network), false);
    assert.equal(byPath.has('terraform/alb.tf'), false);
    assert.equal(byPath.has('terraform/rds.tf'), false);

    // 1 public subnet + direct ingress on port 5000
    assert.match(network, /count\s+= 1/);
    assert.match(network, /from_port\s+= 5000/);

    // External MONGODB_URI + JWT_SECRET handled via AWS Secrets Manager
    assert.ok(secrets);
    assert.match(secrets, /app_secret_mongodb_uri/);
    assert.match(secrets, /app_secret_jwt_secret/);
    assert.match(ecs, /name = "JWT_SECRET"/);

    // Direct single-service outputs include service id and port for public IP lookup
    const outputsTf = byPath.get('terraform/outputs.tf');
    assert.match(outputsTf, /output "public_service_id"/);
    assert.match(outputsTf, /output "public_service_port"/);
    assert.match(outputsTf, /value = 5000/);
  });

  it('provisions private subnets + NAT Gateway + ElastiCache + SQS + S3 + MySQL RDS when Blueprint includes them', () => {
    const fullStackBp = {
      projectId: 'proj_full_private',
      version: 1,
      name: 'Full Private Stack',
      targets: ['docker', 'terraform-aws'],
      requirements: {
        availability: 'survive_server_failure',
        budget: 'moderate',
        expectedUsers: 'high',
        security: 'strict'
      },
      components: [
        {
          id: 'web',
          kind: 'static_frontend',
          label: 'Web',
          zone: 'public',
          config: { runtime: 'static', buildCommand: 'npm run build', outputDir: 'dist', envVars: [] }
        },
        {
          id: 'api',
          kind: 'api_service',
          label: 'Private API',
          zone: 'private',
          replicas: { min: 2, max: 6 },
          config: {
            runtime: 'node20',
            port: 4000,
            healthPath: '/health',
            startCommand: 'node index.js',
            envVars: ['DATABASE_URL', 'REDIS_URL', 'QUEUE_URL']
          }
        },
        {
          id: 'worker',
          kind: 'background_worker',
          label: 'Worker',
          zone: 'private',
          replicas: { min: 2, max: 4 },
          config: { runtime: 'node20', startCommand: 'node worker.js', envVars: ['QUEUE_URL'] }
        },
        {
          id: 'db',
          kind: 'mysql',
          label: 'MySQL DB',
          zone: 'private',
          config: { version: '8.0', backup: { enabled: true, retentionDays: 7 } }
        },
        {
          id: 'cache',
          kind: 'redis',
          label: 'Redis Cache',
          zone: 'private',
          config: { persistence: { enabled: true } }
        },
        {
          id: 'jobs',
          kind: 'queue',
          label: 'Job Queue',
          zone: 'private',
          config: { retentionSeconds: 3600 }
        },
        {
          id: 'media',
          kind: 'storage_bucket',
          label: 'Media Bucket',
          zone: 'private',
          config: { publicAccess: false }
        }
      ],
      connections: [
        { id: 'c1', from: 'web', to: 'api', purpose: 'sends_requests' },
        { id: 'c2', from: 'api', to: 'db', purpose: 'reads_writes' },
        { id: 'c3', from: 'api', to: 'cache', purpose: 'caches' },
        { id: 'c4', from: 'api', to: 'jobs', purpose: 'publishes_to' },
        { id: 'c5', from: 'worker', to: 'jobs', purpose: 'consumes_from' },
        { id: 'c6', from: 'api', to: 'media', purpose: 'stores_objects' }
      ]
    };

    const registry = createDefaultRegistry();
    const result = registry.generateAll(fullStackBp);
    const byPath = new Map(result.files.map((f) => [f.path, f.content]));

    assert.ok(byPath.has('docker/docker-compose.yml'));
    assert.ok(byPath.has('terraform/network.tf'));
    assert.ok(byPath.has('terraform/rds.tf'));
    assert.ok(byPath.has('terraform/elasticache.tf'));
    assert.ok(byPath.has('terraform/sqs.tf'));
    assert.ok(byPath.has('terraform/storage.tf'));

    // Private compute triggers NAT Gateway
    assert.match(byPath.get('terraform/network.tf'), /aws_nat_gateway/);
    // MySQL RDS uses mysql engine, port 3306, multi_az = true (moderate + HA)
    assert.match(byPath.get('terraform/rds.tf'), /engine\s+= "mysql"/);
    assert.match(byPath.get('terraform/rds.tf'), /multi_az\s+= true/);
    // S3 bucket blocks public access
    assert.match(byPath.get('terraform/storage.tf'), /block_public_acls\s+= true/);
  });

  it('enforces MongoDB DocumentDB cost guard on low/moderate budgets and allows it when unconstrained', () => {
    const mongoBp = clone(sampleFixture);
    mongoBp.components.push({
      id: 'nosql',
      kind: 'mongodb',
      label: 'MongoDB',
      zone: 'private',
      config: { version: '7', persistence: { enabled: true } }
    });
    mongoBp.connections.push({
      id: 'conn_api_mongo',
      from: 'api',
      to: 'nosql',
      purpose: 'reads_writes'
    });

    // Rejected when budget is low
    const lowBudgetCheck = validateBlueprint(mongoBp, { generators: [terraformAwsGenerator] });
    assert.equal(lowBudgetCheck.valid, false);
    assert.ok(lowBudgetCheck.errors.some((e) => e.code === 'TF_AWS_MONGODB_BUDGET_GUARD'));

    // Allowed when budget is unconstrained -> generates documentdb.tf and outputs endpoint
    mongoBp.requirements.budget = 'unconstrained';
    const registry = createDefaultRegistry();
    const out = registry.generateAll(mongoBp);
    const byPath = new Map(out.files.map((f) => [f.path, f.content]));
    assert.ok(byPath.has('terraform/documentdb.tf'));
    assert.match(byPath.get('terraform/outputs.tf'), /output "nosql_endpoint"/);
    assert.match(byPath.get('docker/Dockerfile.api'), /aws-global-bundle\.pem/);
    assert.match(byPath.get('docker/Dockerfile.api'), /NODE_EXTRA_CA_CERTS/);
  });

  it('uses two-phase ECR provisioning, passes VITE buildArgKeys, routes multi-frontends, and isolates connected DBs', () => {
    const multiBp = {
      projectId: 'proj_very_long_monorepo_platform_deployment_id',
      version: 1,
      name: 'Multi-Service Platform',
      targets: ['terraform-aws'],
      requirements: {
        availability: 'survive_server_failure',
        budget: 'moderate',
        expectedUsers: 'high',
        security: 'strict'
      },
      components: [
        {
          id: 'web',
          kind: 'static_frontend',
          label: 'Storefront',
          zone: 'public',
          config: { runtime: 'static', buildCommand: 'npm run build', outputDir: 'dist', envVars: ['VITE_API_URL'] }
        },
        {
          id: 'admin_portal',
          kind: 'static_frontend',
          label: 'Admin',
          zone: 'public',
          config: { runtime: 'static', buildCommand: 'npm run build', outputDir: 'dist', envVars: [] }
        },
        {
          id: 'users_api',
          kind: 'api_service',
          label: 'Users API',
          zone: 'private',
          replicas: { min: 2, max: 4 },
          config: { runtime: 'node20', port: 4001, healthPath: '/health', startCommand: 'node users.js', envVars: ['DATABASE_URL'] }
        },
        {
          id: 'orders_api',
          kind: 'api_service',
          label: 'Orders API',
          zone: 'private',
          replicas: { min: 2, max: 4 },
          config: { runtime: 'node20', port: 4002, healthPath: '/health', startCommand: 'node orders.js', envVars: ['DATABASE_URL'] }
        },
        {
          id: 'users_db',
          kind: 'postgres',
          label: 'Users DB',
          zone: 'private',
          config: { version: '16', backup: { enabled: true, retentionDays: 7 } }
        },
        {
          id: 'orders_db',
          kind: 'postgres',
          label: 'Orders DB',
          zone: 'private',
          config: { version: '16', backup: { enabled: true, retentionDays: 7 } }
        },
        {
          id: 'very_long_redis_cache_component',
          kind: 'redis',
          label: 'Redis',
          zone: 'private',
          config: { persistence: { enabled: false } }
        },
        {
          id: 'very_long_media_assets_bucket_id',
          kind: 'storage_bucket',
          label: 'Media',
          zone: 'private',
          config: { publicAccess: false }
        }
      ],
      connections: [
        { id: 'c1', from: 'web', to: 'users_api', purpose: 'sends_requests' },
        { id: 'c2', from: 'admin_portal', to: 'orders_api', purpose: 'sends_requests' },
        { id: 'c3', from: 'users_api', to: 'users_db', purpose: 'reads_writes' },
        { id: 'c4', from: 'orders_api', to: 'orders_db', purpose: 'reads_writes' },
        { id: 'c5', from: 'users_api', to: 'very_long_redis_cache_component', purpose: 'caches' },
        { id: 'c6', from: 'orders_api', to: 'very_long_media_assets_bucket_id', purpose: 'stores_objects' }
      ]
    };

    const registry = createGeneratorRegistry([terraformAwsGenerator]);
    const out = registry.generateForTarget('terraform-aws', multiBp);
    const byPath = new Map(out.files.map((f) => [f.path, f.content]));

    // Two-phase ECR before docker push + replan before apply + VITE buildArgKeys
    const actionSeq = out.steps.map((s) => s.action);
    const ecrTargetIdx = actionSeq.indexOf('terraform_apply_target');
    const pushIdx = actionSeq.indexOf('docker_push');
    const replanIdx = actionSeq.lastIndexOf('terraform_plan');
    const applyIdx = actionSeq.indexOf('terraform_apply');
    assert.ok(ecrTargetIdx > -1 && ecrTargetIdx < pushIdx);
    assert.ok(pushIdx < replanIdx && replanIdx < applyIdx);

    const webBuildStep = out.steps.find((s) => s.id === 'build_web');
    assert.equal(webBuildStep?.args?.buildArgKeys, 'VITE_API_URL');

    // ALB attaches rule for secondary static frontend
    const alb = byPath.get('terraform/alb.tf');
    assert.match(alb, /resource "aws_lb_listener_rule" "admin_portal"/);

    // Each API connects to its own connected DB rather than hardcoded [0], and VITE_API_URL is omitted at runtime
    const ecs = byPath.get('terraform/ecs.tf');
    const usersBlock = ecs.slice(ecs.indexOf('resource "aws_ecs_task_definition" "users_api"'), ecs.indexOf('resource "aws_ecs_service" "users_api"'));
    const ordersBlock = ecs.slice(ecs.indexOf('resource "aws_ecs_task_definition" "orders_api"'), ecs.indexOf('resource "aws_ecs_service" "orders_api"'));
    assert.match(usersBlock, /aws_secretsmanager_secret\.users_db_url\.arn/);
    assert.match(ordersBlock, /aws_secretsmanager_secret\.orders_db_url\.arn/);
    assert.equal(/VITE_API_URL/.test(ecs), false);

    // AWS S3 & ElastiCache identifier limits use trimsuffix + bounded slugs without underscores
    assert.match(byPath.get('terraform/storage.tf'), /trimsuffix\(substr\(var\.project_name, 0, 18\), "-"\)\}-very-long-media-a-/);
    assert.match(byPath.get('terraform/elasticache.tf'), /trimsuffix\(substr\(var\.project_name, 0, 19\), "-"\)\}-very-long-redis-cac/);

    // ALB output includes ready-to-open app_url
    const outputsTf = byPath.get('terraform/outputs.tf');
    assert.match(outputsTf, /output "alb_dns_name"/);
    assert.match(outputsTf, /output "app_url"/);
  });
});
