const { resolveAwsTopologyPlan } = require('./sizing');
const { tfId } = require('./hcl');
const {
  collectAppSecretKeys,
  renderProvidersTf,
  renderVariablesTf,
  renderNetworkTf,
  renderAlbTf,
  renderEcsTf,
  renderRdsTf,
  renderElasticacheTf,
  renderDocumentDbTf,
  renderSqsTf,
  renderStorageTf,
  renderSecretsTf,
  renderOutputsTf,
  renderTfvarsExample
} = require('./templates');

const UNSAFE_TEXT_REGEX = /[\r\n\0]/;

const terraformAwsGenerator = {
  id: 'terraform-aws',

  supports(blueprint) {
    const issues = [];
    const components = Array.isArray(blueprint?.components) ? blueprint.components : [];
    const budget = blueprint?.requirements?.budget || 'low';

    for (const comp of components) {
      if (!comp || !comp.id) continue;

      if (comp.kind === 'mongodb' && budget !== 'unconstrained') {
        issues.push({
          severity: 'error',
          code: 'TF_AWS_MONGODB_BUDGET_GUARD',
          message: `AWS DocumentDB for '${comp.id}' requires 'unconstrained' budget (~$200/mo minimum). For low/moderate budgets, remove '${comp.id}' and connect MongoDB Atlas via MONGODB_URI in your API envVars.`,
          target: { type: 'component', id: comp.id }
        });
      }

      if (
        (comp.kind === 'postgres' || comp.kind === 'mysql') &&
        comp.config?.version &&
        !/^[0-9]+(\.[0-9]+)*$/.test(comp.config.version)
      ) {
        issues.push({
          severity: 'error',
          code: 'TF_AWS_INVALID_DB_VERSION',
          message: `Database '${comp.id}' version '${comp.config.version}' must be a numeric RDS engine version (e.g. '15' or '8.0').`,
          target: { type: 'component', id: comp.id, field: 'config.version' }
        });
      }

      if (comp.kind === 'api_service' && comp.config?.healthPath && UNSAFE_TEXT_REGEX.test(comp.config.healthPath)) {
        issues.push({
          severity: 'error',
          code: 'TF_AWS_UNSAFE_HEALTH_PATH',
          message: `Component '${comp.id}' healthPath contains invalid newline characters.`,
          target: { type: 'component', id: comp.id, field: 'config.healthPath' }
        });
      }
    }

    return {
      supported: issues.length === 0,
      issues
    };
  },

  generate(blueprint) {
    const plan = resolveAwsTopologyPlan(blueprint);
    const appSecretKeys = collectAppSecretKeys(plan);

    const files = [
      { path: 'terraform/providers.tf', role: 'execute', content: renderProvidersTf(blueprint) },
      { path: 'terraform/variables.tf', role: 'execute', content: renderVariablesTf(blueprint, plan, appSecretKeys) },
      { path: 'terraform/network.tf', role: 'execute', content: renderNetworkTf(blueprint, plan) },
      { path: 'terraform/outputs.tf', role: 'execute', content: renderOutputsTf(plan) },
      { path: 'terraform/terraform.tfvars.example', role: 'deliver', content: renderTfvarsExample(blueprint, plan, appSecretKeys) }
    ];

    if (plan.needsAlb) {
      files.push({ path: 'terraform/alb.tf', role: 'execute', content: renderAlbTf(plan) });
    }
    if (plan.computeServices.length > 0) {
      files.push({ path: 'terraform/ecs.tf', role: 'execute', content: renderEcsTf(blueprint, plan, appSecretKeys) });
    }
    if (plan.rdsDatabases.length > 0) {
      files.push({ path: 'terraform/rds.tf', role: 'execute', content: renderRdsTf(plan) });
    }
    if (plan.caches.length > 0) {
      files.push({ path: 'terraform/elasticache.tf', role: 'execute', content: renderElasticacheTf(plan) });
    }
    if (plan.mongoDbs.length > 0) {
      files.push({ path: 'terraform/documentdb.tf', role: 'execute', content: renderDocumentDbTf(plan) });
    }
    if (plan.queues.length > 0) {
      files.push({ path: 'terraform/sqs.tf', role: 'execute', content: renderSqsTf(plan) });
    }
    if (plan.buckets.length > 0) {
      files.push({ path: 'terraform/storage.tf', role: 'execute', content: renderStorageTf(plan) });
    }
    if (appSecretKeys.length > 0) {
      files.push({ path: 'terraform/secrets.tf', role: 'execute', content: renderSecretsTf(appSecretKeys) });
    }

    const steps = [
      { id: 'tf_init', action: 'terraform_init', workingDir: 'terraform', requiresConfirmation: false },
      { id: 'tf_validate', action: 'terraform_validate', workingDir: 'terraform', requiresConfirmation: false },
      { id: 'tf_plan', action: 'terraform_plan', workingDir: 'terraform', requiresConfirmation: false },
      { id: 'tf_show_plan', action: 'terraform_show_plan', workingDir: 'terraform', requiresConfirmation: false }
    ];

    if (plan.computeServices.length > 0) {
      const ecrTargets = plan.computeServices
        .map((c) => `aws_ecr_repository.${tfId(c.id)}`)
        .join(',');

      steps.push({
        id: 'tf_apply_ecr',
        action: 'terraform_apply_target',
        workingDir: 'terraform',
        requiresConfirmation: true,
        args: { targets: ecrTargets }
      });

      for (const comp of plan.computeServices) {
        const rid = tfId(comp.id);
        const args = {
          componentId: comp.id,
          dockerfile: `docker/Dockerfile.${comp.id}`,
          context: comp.config?.rootDir || '.'
        };
        if (
          comp.kind === 'static_frontend' &&
          Array.isArray(comp.config?.envVars) &&
          comp.config.envVars.length > 0
        ) {
          args.buildArgKeys = comp.config.envVars.join(',');
        }
        steps.push({
          id: `build_${rid}`.slice(0, 40),
          action: 'docker_build',
          workingDir: '.',
          requiresConfirmation: true,
          args
        });
      }

      steps.push({
        id: 'aws_ecr_login',
        action: 'aws_ecr_login',
        workingDir: '.',
        requiresConfirmation: true
      });

      for (const comp of plan.computeServices) {
        const rid = tfId(comp.id);
        steps.push({
          id: `push_${rid}`.slice(0, 40),
          action: 'docker_push',
          workingDir: '.',
          requiresConfirmation: true,
          args: { componentId: comp.id }
        });
      }

      // Refresh saved plan after ECR target apply + image push so tf_apply never reads a stale plan
      steps.push({
        id: 'tf_replan',
        action: 'terraform_plan',
        workingDir: 'terraform',
        requiresConfirmation: false
      });
    }

    steps.push({
      id: 'tf_apply',
      action: 'terraform_apply',
      workingDir: 'terraform',
      requiresConfirmation: true
    });

    return { files, steps };
  }
};

module.exports = {
  terraformAwsGenerator,
  resolveAwsTopologyPlan
};
