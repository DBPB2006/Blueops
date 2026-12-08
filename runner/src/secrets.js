const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');

function parseDotEnv(content) {
  const out = {};
  if (!content || typeof content !== 'string') return out;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let val = match[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }

  return out;
}

function parseTfvarsExample(content) {
  const result = {
    awsRegion: 'us-east-1',
    projectName: null,
    appSecretKeys: []
  };
  if (!content || typeof content !== 'string') return result;

  const regionMatch = content.match(/^\s*aws_region\s*=\s*"([^"]+)"/m);
  if (regionMatch) result.awsRegion = regionMatch[1];

  const projMatch = content.match(/^\s*project_name\s*=\s*"([^"]+)"/m);
  if (projMatch) result.projectName = projMatch[1];

  const blockMatch = content.match(/app_secrets\s*=\s*\{([\s\S]*?)\}/);
  if (blockMatch) {
    for (const line of blockMatch[1].split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/);
      if (m) result.appSecretKeys.push(m[1]);
    }
  }

  return result;
}

function escapeHclString(val) {
  return JSON.stringify(String(val));
}

function loadLocalEnvMap({ repoDir, envFile } = {}) {
  const candidates = [];
  if (repoDir) {
    candidates.push(
      path.join(repoDir, '.env'),
      path.join(repoDir, '.env.local'),
      path.join(repoDir, 'backend', '.env'),
      path.join(repoDir, 'frontend', '.env'),
      path.join(repoDir, 'apps', 'api', '.env'),
      path.join(repoDir, 'apps', 'web', '.env')
    );
  }
  if (envFile) {
    candidates.push(path.resolve(envFile));
  }

  const merged = {};
  for (const filePath of candidates) {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      Object.assign(merged, parseDotEnv(fs.readFileSync(filePath, 'utf8')));
    }
  }
  return merged;
}

async function resolveKeyValues(
  keys,
  {
    localEnv = {},
    processEnv = process.env,
    defaults = {},
    promptFn = null
  } = {}
) {
  const resolved = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(localEnv, key) && localEnv[key] !== '') {
      resolved[key] = localEnv[key];
    } else if (Object.prototype.hasOwnProperty.call(processEnv, key) && processEnv[key] !== '') {
      resolved[key] = processEnv[key];
    } else if (typeof promptFn === 'function') {
      const answer = await promptFn(key, defaults[key]);
      resolved[key] = answer !== undefined && answer !== '' ? answer : (defaults[key] ?? '');
    } else if (Object.prototype.hasOwnProperty.call(defaults, key)) {
      resolved[key] = defaults[key];
    }
  }
  return resolved;
}

function createTerminalPrompter() {
  if (!process.stdin.isTTY) return null;
  return async (key, defaultVal) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const suffix = defaultVal ? ` [${defaultVal}]` : '';
      const answer = await rl.question(`Enter local value for ${key}${suffix}: `);
      return answer.trim();
    } finally {
      rl.close();
    }
  };
}

async function prepareLocalTerraformVars({
  repoDir,
  envFile,
  awsRegionOverride,
  promptFn = createTerminalPrompter(),
  processEnv = process.env
}) {
  const tfDir = path.join(repoDir, 'terraform');
  const examplePath = path.join(tfDir, 'terraform.tfvars.example');
  const tfvarsPath = path.join(tfDir, 'terraform.tfvars');

  const exampleContent = fs.existsSync(examplePath) ? fs.readFileSync(examplePath, 'utf8') : '';
  const parsed = parseTfvarsExample(exampleContent);
  const localEnv = loadLocalEnvMap({ repoDir, envFile });

  // Preserve existing terraform.tfvars secrets if user already created it locally,
  // while reading aws_region from terraform.tfvars so ECR/ECS CLI calls match Terraform's region.
  if (fs.existsSync(tfvarsPath)) {
    const existingContent = fs.readFileSync(tfvarsPath, 'utf8');
    const existingRegionMatch = existingContent.match(/^\s*aws_region\s*=\s*"([^"]+)"/m);
    const awsRegion =
      awsRegionOverride ||
      (existingRegionMatch ? existingRegionMatch[1] : null) ||
      localEnv.AWS_REGION ||
      processEnv.AWS_REGION ||
      parsed.awsRegion ||
      'us-east-1';
    return { tfvarsPath, awsRegion, reusedExisting: true };
  }

  const awsRegion = awsRegionOverride || localEnv.AWS_REGION || processEnv.AWS_REGION || parsed.awsRegion || 'us-east-1';

  const secretValues = await resolveKeyValues(parsed.appSecretKeys, {
    localEnv,
    processEnv,
    promptFn
  });

  const lines = [
    '# Generated locally by BlueOps Runner (never uploaded to Control Plane)',
    `aws_region   = ${escapeHclString(awsRegion)}`
  ];
  if (parsed.projectName) {
    lines.push(`project_name = ${escapeHclString(parsed.projectName)}`);
  }
  lines.push('');

  if (parsed.appSecretKeys.length > 0) {
    lines.push('app_secrets = {');
    for (const key of parsed.appSecretKeys) {
      const val = secretValues[key] || 'CHANGE_ME_LOCALLY';
      lines.push(`  ${key} = ${escapeHclString(val)}`);
    }
    lines.push('}', '');
  }

  fs.mkdirSync(tfDir, { recursive: true });
  fs.writeFileSync(tfvarsPath, lines.join('\n'), { mode: 0o600 });

  return { tfvarsPath, awsRegion, reusedExisting: false };
}

async function prepareLocalDockerEnv({
  repoDir,
  envFile,
  promptFn = createTerminalPrompter(),
  processEnv = process.env
}) {
  const dockerDir = path.join(repoDir, 'docker');
  const examplePath = path.join(dockerDir, '.env.example');
  const envPath = path.join(dockerDir, '.env');

  if (!fs.existsSync(examplePath) || fs.existsSync(envPath)) {
    return { envPath, reusedExisting: fs.existsSync(envPath) };
  }

  const exampleDefaults = parseDotEnv(fs.readFileSync(examplePath, 'utf8'));
  const localEnv = loadLocalEnvMap({ repoDir, envFile });
  const resolved = await resolveKeyValues(Object.keys(exampleDefaults), {
    localEnv,
    processEnv,
    defaults: exampleDefaults,
    promptFn
  });

  const lines = ['# Generated locally by BlueOps Runner'];
  for (const [key, val] of Object.entries(resolved)) {
    lines.push(`${key}=${String(val).replace(/[\r\n\0]/g, '')}`);
  }
  lines.push('');

  fs.writeFileSync(envPath, lines.join('\n'), { mode: 0o600 });
  return { envPath, reusedExisting: false };
}

module.exports = {
  parseDotEnv,
  parseTfvarsExample,
  loadLocalEnvMap,
  resolveKeyValues,
  prepareLocalTerraformVars,
  prepareLocalDockerEnv
};
