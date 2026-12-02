const { spawn } = require('node:child_process');
const { runSpawn } = require('./executor');

async function probeBinary(binary, args, { spawnImpl = spawn, cwd = process.cwd(), env = process.env } = {}) {
  try {
    const res = await runSpawn({
      binary,
      args,
      cwd,
      env,
      spawnImpl,
      captureStdout: true
    });
    return { installed: true, output: res.stdout.trim() };
  } catch (err) {
    return {
      installed: err?.code !== 'ENOENT',
      error: err?.message || String(err),
      code: err?.code
    };
  }
}

async function checkLocalTools({ target = 'all', spawnImpl = spawn, cwd = process.cwd() } = {}) {
  const needsTerraform = target === 'all' || target === 'terraform-aws';
  const needsDocker = target === 'all' || target === 'terraform-aws' || target === 'docker';
  const needsAws = target === 'all' || target === 'terraform-aws';

  const tools = {};
  const missing = [];

  if (needsTerraform) {
    const tf = await probeBinary('terraform', ['version'], { spawnImpl, cwd });
    tools.terraform = {
      ok: Boolean(tf.installed && !tf.error),
      version: tf.output ? tf.output.split('\n')[0] : null,
      ...(tf.error ? { error: tf.error } : {})
    };
    if (!tools.terraform.ok) missing.push('terraform');
  }

  if (needsDocker) {
    const dockerBin = await probeBinary('docker', ['--version'], { spawnImpl, cwd });
    const dockerDaemon = dockerBin.installed && !dockerBin.error
      ? await probeBinary('docker', ['info', '--format', '{{.ServerVersion}}'], { spawnImpl, cwd })
      : { installed: false, error: 'docker CLI not installed' };

    tools.docker = {
      ok: Boolean(dockerBin.installed && !dockerBin.error),
      version: dockerBin.output || null,
      daemonRunning: Boolean(dockerDaemon.installed && !dockerDaemon.error),
      ...(dockerDaemon.error ? { daemonError: dockerDaemon.error } : {})
    };
    if (!tools.docker.ok) {
      missing.push('docker');
    } else if (!tools.docker.daemonRunning) {
      missing.push('docker-daemon');
    }
  }

  if (needsAws) {
    const awsBin = await probeBinary('aws', ['--version'], { spawnImpl, cwd });
    const awsIdentity = awsBin.installed && !awsBin.error
      ? await probeBinary('aws', ['sts', 'get-caller-identity', '--output', 'json'], { spawnImpl, cwd })
      : { installed: false, error: 'aws CLI not installed' };

    let identity = null;
    if (awsIdentity.output) {
      try {
        identity = JSON.parse(awsIdentity.output);
      } catch {
        identity = null;
      }
    }

    tools.aws = {
      ok: Boolean(awsBin.installed && !awsBin.error),
      version: awsBin.output || null,
      credentialsConfigured: Boolean(identity?.Account),
      account: identity?.Account || null,
      ...(awsIdentity.error ? { credentialsError: awsIdentity.error } : {})
    };

    if (!tools.aws.ok) {
      missing.push('aws');
    } else if (!tools.aws.credentialsConfigured) {
      missing.push('aws-credentials');
    }
  }

  return {
    ok: missing.length === 0,
    missing,
    tools
  };
}

/**
 * Resolves temporary or SSO/Console-login AWS CLI credentials locally via
 * `aws configure export-credentials --format process` so Terraform receives
 * valid AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SESSION_TOKEN in child
 * process env without ever persisting or transmitting credentials.
 */
async function resolveLocalAwsEnv({
  spawnImpl = spawn,
  cwd = process.cwd(),
  baseEnv = process.env
} = {}) {
  if (baseEnv?.AWS_ACCESS_KEY_ID && baseEnv?.AWS_SECRET_ACCESS_KEY) {
    return {};
  }

  const res = await probeBinary(
    'aws',
    ['configure', 'export-credentials', '--format', 'process'],
    { spawnImpl, cwd, env: baseEnv }
  );

  if (!res.installed || res.error || !res.output) {
    return {};
  }

  try {
    const creds = JSON.parse(res.output);
    if (!creds?.AccessKeyId || !creds?.SecretAccessKey) {
      return {};
    }
    return {
      AWS_ACCESS_KEY_ID: String(creds.AccessKeyId),
      AWS_SECRET_ACCESS_KEY: String(creds.SecretAccessKey),
      ...(creds.SessionToken ? { AWS_SESSION_TOKEN: String(creds.SessionToken) } : {})
    };
  } catch {
    return {};
  }
}

module.exports = {
  checkLocalTools,
  resolveLocalAwsEnv
};
