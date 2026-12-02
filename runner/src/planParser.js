const fs = require('node:fs');
const { PlanSummarySchema } = require('@blueops/schema');

function classifyResourceActions(actions) {
  if (!Array.isArray(actions) || actions.length === 0) return 'no-op';
  if (actions.includes('delete') && actions.includes('create')) return 'replace';
  if (actions.includes('delete')) return 'delete';
  if (actions.includes('create')) return 'create';
  if (actions.includes('update')) return 'update';
  return 'no-op';
}

function parseTerraformPlanJson(rawInput) {
  const planObj = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
  if (!planObj || typeof planObj !== 'object') {
    throw new Error('Terraform plan JSON must be an object');
  }

  const changes = Array.isArray(planObj.resource_changes) ? planObj.resource_changes : [];
  const create = [];
  const update = [];
  const destroy = [];
  let unchangedCount = 0;

  for (const rc of changes) {
    if (!rc || !rc.address) continue;
    const action = classifyResourceActions(rc.change?.actions);
    const entry = {
      address: String(rc.address),
      type: String(rc.type || 'unknown'),
      name: String(rc.name || rc.address),
      action
    };

    if (action === 'create') {
      create.push(entry);
    } else if (action === 'update') {
      update.push(entry);
    } else if (action === 'delete' || action === 'replace') {
      destroy.push(entry);
    } else {
      unchangedCount += 1;
    }
  }

  return PlanSummarySchema.parse({
    formatVersion: 1,
    create,
    update,
    destroy,
    unchangedCount,
    hasDestructiveChanges: destroy.length > 0
  });
}

function formatPlanSummary(summary) {
  const lines = [
    '=== Dry-Run Deployment Plan ===',
    `  + Create:    ${summary.create.length}`,
    `  ~ Update:    ${summary.update.length}`,
    `  - Destroy/Replace: ${summary.destroy.length}`,
    `  = Unchanged: ${summary.unchangedCount}`
  ];

  for (const item of summary.create) {
    lines.push(`    + ${item.address}`);
  }
  for (const item of summary.update) {
    lines.push(`    ~ ${item.address}`);
  }
  for (const item of summary.destroy) {
    lines.push(`    ! [${item.action.toUpperCase()}] ${item.address}`);
  }

  if (summary.hasDestructiveChanges) {
    lines.push('  WARNING: This plan includes destructive resource deletions or replacements.');
  }

  return lines.join('\n');
}

function readEcrRepositoriesFromState(tfStatePath) {
  if (!fs.existsSync(tfStatePath)) {
    return {};
  }
  const raw = fs.readFileSync(tfStatePath, 'utf8');
  const state = JSON.parse(raw);
  const resources = Array.isArray(state?.resources) ? state.resources : [];
  const reposByTfName = {};

  for (const res of resources) {
    if (res?.type === 'aws_ecr_repository' && res?.name) {
      const url = res?.instances?.[0]?.attributes?.repository_url;
      if (typeof url === 'string' && url.length > 0) {
        reposByTfName[res.name] = url;
      }
    }
  }

  return reposByTfName;
}

module.exports = {
  parseTerraformPlanJson,
  formatPlanSummary,
  readEcrRepositoriesFromState
};
