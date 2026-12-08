const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  RUNNER_COMMAND_ALLOWLIST,
  ExecutionJobStepSchema,
  isSafeRelativePath
} = require('@blueops/schema');

const SHELL_METACHAR_REGEX = /[;&|`$<>()\n\r\0]/;
const SAFE_TF_TARGET_REGEX = /^[a-zA-Z0-9_.-]+$/;
const SAFE_IMAGE_TAG_REGEX = /^[a-zA-Z0-9._\/:-]{1,255}$/;
const SAFE_REGION_REGEX = /^[a-z]{2}-[a-z]+-\d+$/;
const SAFE_REGISTRY_HOST_REGEX = /^[a-zA-Z0-9.-]{1,255}$/;
const SAFE_ENV_KEY_REGEX = /^[A-Z][A-Z0-9_]*$/;

class RunnerSecurityError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RunnerSecurityError';
    this.code = code;
  }
}

function assertSafeArgsRecord(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new RunnerSecurityError('INVALID_ARGS', 'Step args must be a plain object');
  }

  for (const [key, value] of Object.entries(args)) {
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(key)) {
      throw new RunnerSecurityError('UNSAFE_ARG_KEY', `Unsafe step arg key '${key}'`);
    }
    if (typeof value === 'string') {
      if (SHELL_METACHAR_REGEX.test(value)) {
        throw new RunnerSecurityError(
          'SHELL_METACHAR_DETECTED',
          `Shell metacharacter rejected in arg '${key}'`
        );
      }
    } else if (typeof value !== 'number' && typeof value !== 'boolean') {
      throw new RunnerSecurityError('INVALID_ARG_VALUE', `Invalid value type for arg '${key}'`);
    }
  }
}

function resolveSafePath(baseDir, relPath) {
  if (!isSafeRelativePath(relPath)) {
    throw new RunnerSecurityError(
      'UNSAFE_PATH',
      `Unsafe relative path '${relPath}' rejected`
    );
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new RunnerSecurityError(
      'PATH_ESCAPE',
      `Path '${relPath}' escapes workspace directory`
    );
  }
  return resolvedTarget;
}

function buildAllowlistedCommand(step, { baseDir, context = {} } = {}) {
  const parsedStep = ExecutionJobStepSchema.safeParse(step);
  if (!parsedStep.success) {
    throw new RunnerSecurityError(
      'INVALID_STEP_CONTRACT',
      parsedStep.error.issues.map((i) => i.message).join('; ')
    );
  }

  const validStep = parsedStep.data;
  const allowEntry = RUNNER_COMMAND_ALLOWLIST[validStep.action];
  if (!allowEntry) {
    throw new RunnerSecurityError(
      'ACTION_NOT_ALLOWLISTED',
      `Action '${validStep.action}' is not in RUNNER_COMMAND_ALLOWLIST`
    );
  }

  assertSafeArgsRecord(validStep.args);
  const cwd = resolveSafePath(baseDir, validStep.workingDir || '.');
  const args = [...allowEntry.fixedArgs];

  switch (validStep.action) {
    case 'terraform_init':
    case 'terraform_validate':
    case 'terraform_plan':
    case 'terraform_show_plan':
    case 'terraform_apply':
    case 'terraform_destroy':
    case 'terraform_output':
    case 'docker_compose_up':
    case 'docker_compose_down':
      break;

    case 'terraform_apply_target': {
      const rawTargets = String(validStep.args.targets || '').trim();
      if (!rawTargets) {
        throw new RunnerSecurityError('MISSING_TARGETS', 'terraform_apply_target requires targets');
      }
      const targets = rawTargets.split(',').map((t) => t.trim()).filter(Boolean);
      if (targets.length === 0) {
        throw new RunnerSecurityError('MISSING_TARGETS', 'terraform_apply_target targets cannot be empty');
      }
      for (const target of targets) {
        if (!SAFE_TF_TARGET_REGEX.test(target)) {
          throw new RunnerSecurityError(
            'UNSAFE_TF_TARGET',
            `Unsafe Terraform target '${target}' rejected`
          );
        }
        args.push(`-target=${target}`);
      }
      break;
    }

    case 'docker_build': {
      const compId = String(validStep.args.componentId || '').trim();
      const dockerfileRel = String(validStep.args.dockerfile || '').trim();
      const contextRel = String(validStep.args.context || '.').trim();

      if (!dockerfileRel) {
        throw new RunnerSecurityError('MISSING_DOCKERFILE', 'docker_build requires dockerfile path');
      }
      resolveSafePath(baseDir, dockerfileRel);
      resolveSafePath(baseDir, contextRel);

      const imageTag =
        context.imageTag ||
        (compId && /^[a-z0-9_-]{1,32}$/.test(compId) ? `blueops-${compId}:latest` : '');
      if (!SAFE_IMAGE_TAG_REGEX.test(imageTag)) {
        throw new RunnerSecurityError('INVALID_IMAGE_TAG', `Unsafe or missing image tag '${imageTag}'`);
      }

      args.push('--platform', 'linux/amd64', '-t', imageTag, '-f', dockerfileRel);

      if (validStep.args.buildArgKeys) {
        const keys = String(validStep.args.buildArgKeys)
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean);
        const buildArgsMap = context.buildArgs || {};
        for (const key of keys) {
          if (!SAFE_ENV_KEY_REGEX.test(key)) {
            throw new RunnerSecurityError('UNSAFE_BUILD_ARG_KEY', `Unsafe build-arg key '${key}'`);
          }
          if (Object.prototype.hasOwnProperty.call(buildArgsMap, key)) {
            const val = String(buildArgsMap[key]);
            if (/[\r\n\0]/.test(val)) {
              throw new RunnerSecurityError('UNSAFE_BUILD_ARG_VALUE', `Newline rejected in build-arg '${key}'`);
            }
            args.push('--build-arg', `${key}=${val}`);
          }
        }
      }

      args.push(contextRel);
      break;
    }

    case 'docker_push': {
      const imageTag = String(context.imageTag || '').trim();
      if (!SAFE_IMAGE_TAG_REGEX.test(imageTag)) {
        throw new RunnerSecurityError('INVALID_IMAGE_TAG', `Unsafe or missing push image tag '${imageTag}'`);
      }
      args.push(imageTag);
      break;
    }

    case 'aws_ecr_login': {
      const region = String(context.awsRegion || 'us-east-1').trim();
      if (!SAFE_REGION_REGEX.test(region)) {
        throw new RunnerSecurityError('INVALID_AWS_REGION', `Unsafe AWS region '${region}'`);
      }
      args.push('--region', region);
      break;
    }

    default:
      throw new RunnerSecurityError(
        'ACTION_NOT_ALLOWLISTED',
        `Unsupported allowlist action '${validStep.action}'`
      );
  }

  return {
    binary: allowEntry.binary,
    args,
    cwd
  };
}

function runSpawn({
  binary,
  args,
  cwd,
  env = process.env,
  stdinData = null,
  spawnImpl = spawn,
  onStdout,
  onStderr,
  captureStdout = true
}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(binary, args, {
      cwd,
      shell: false,
      env
    });

    const stdoutChunks = [];
    const stderrChunks = [];

    if (stdinData !== null && child.stdin) {
      child.stdin.write(stdinData);
      child.stdin.end();
    }

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        const text = String(chunk);
        if (captureStdout) stdoutChunks.push(text);
        if (typeof onStdout === 'function') onStdout(text);
      });
    }

    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        const text = String(chunk);
        stderrChunks.push(text);
        if (typeof onStderr === 'function') onStderr(text);
      });
    }

    child.on('error', (err) => {
      reject(err);
    });

    child.on('close', (code) => {
      const stdout = stdoutChunks.join('');
      const stderr = stderrChunks.join('');
      if (code !== 0) {
        const err = new Error(
          `Command '${binary} ${args.join(' ')}' exited with code ${code}${
            stderr ? `: ${stderr.trim()}` : ''
          }`
        );
        err.code = 'STEP_EXECUTION_FAILED';
        err.exitCode = code;
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ exitCode: 0, stdout, stderr });
    });
  });
}

async function executeAllowlistedStep(
  step,
  {
    baseDir,
    context = {},
    spawnImpl = spawn,
    env = process.env,
    onStdout,
    onStderr
  } = {}
) {
  const command = buildAllowlistedCommand(step, { baseDir, context });

  // aws_ecr_login fetches short-lived ECR password and pipes it directly via stdin to docker login (no shell pipe)
  if (step.action === 'aws_ecr_login') {
    const registryHost = String(context.registryHost || '').trim();
    if (!SAFE_REGISTRY_HOST_REGEX.test(registryHost)) {
      throw new RunnerSecurityError(
        'INVALID_REGISTRY_HOST',
        `Unsafe or missing ECR registry host '${registryHost}'`
      );
    }

    const tokenRes = await runSpawn({
      binary: command.binary,
      args: command.args,
      cwd: command.cwd,
      env,
      spawnImpl,
      captureStdout: true
      // Do NOT forward the ECR password to log stream
    });

    const password = tokenRes.stdout.trim();
    if (!password) {
      throw new Error('aws ecr get-login-password returned empty token');
    }

    return runSpawn({
      binary: 'docker',
      args: ['login', '--username', 'AWS', '--password-stdin', registryHost],
      cwd: command.cwd,
      env,
      stdinData: `${password}\n`,
      spawnImpl,
      onStdout,
      onStderr
    });
  }

  // Never stream raw JSON dumps into user console logs
  const silentStdout = step.action === 'terraform_show_plan' || step.action === 'terraform_output';

  return runSpawn({
    binary: command.binary,
    args: command.args,
    cwd: command.cwd,
    env,
    spawnImpl,
    onStdout: silentStdout ? undefined : onStdout,
    onStderr
  });
}

module.exports = {
  RunnerSecurityError,
  SHELL_METACHAR_REGEX,
  assertSafeArgsRecord,
  resolveSafePath,
  buildAllowlistedCommand,
  runSpawn,
  executeAllowlistedStep
};
