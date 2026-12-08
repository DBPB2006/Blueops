const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const { ExecutionJobSchema, isSafeRelativePath } = require('@blueops/schema');
const {
  RunnerSecurityError,
  resolveSafePath,
  executeAllowlistedStep
} = require('./executor');
const { checkLocalTools, resolveLocalAwsEnv } = require('./tools');
const {
  parseTerraformPlanJson,
  formatPlanSummary,
  readEcrRepositoriesFromState
} = require('./planParser');
const {
  loadLocalEnvMap,
  prepareLocalTerraformVars,
  prepareLocalDockerEnv
} = require('./secrets');
const { createRunnerClient } = require('./client');
const { collectDeploymentOutputs } = require('./outputs');

function canonicalizeJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const entries = keys
    .filter((k) => value[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalizeJson(value[k])}`);
  return `{${entries.join(',')}}`;
}

function verifyManifestSignature(manifest, signature, secret) {
  if (!secret) return true;
  if (!signature || typeof signature !== 'string') return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(canonicalizeJson(manifest), 'utf8')
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sha256Normalized(content) {
  const normalized = String(content).replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function tfId(id) {
  return String(id).replace(/[^a-zA-Z0-9_]/g, '_');
}

function writeVerifiedArtifacts(repoDir, manifest, downloadedArtifacts) {
  const expectedMap = new Map(manifest.artifacts.map((a) => [a.path, a]));
  const downloadedMap = new Map(downloadedArtifacts.map((a) => [a.path, a]));

  for (const [artPath, meta] of expectedMap.entries()) {
    if (!isSafeRelativePath(artPath)) {
      throw new RunnerSecurityError('UNSAFE_ARTIFACT_PATH', `Unsafe artifact path '${artPath}'`);
    }
    const downloaded = downloadedMap.get(artPath);
    if (!downloaded || typeof downloaded.content !== 'string') {
      throw new Error(`Missing artifact '${artPath}' in Control Plane bundle`);
    }

    const actualSha = sha256Normalized(downloaded.content);
    const expectedSha = meta.sha256 || downloaded.sha256;
    if (expectedSha && actualSha !== expectedSha) {
      throw new RunnerSecurityError(
        'ARTIFACT_CHECKSUM_MISMATCH',
        `SHA-256 verification failed for artifact '${artPath}'`
      );
    }

    const destPath = resolveSafePath(repoDir, artPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, downloaded.content.replace(/\r\n/g, '\n'), 'utf8');
  }
}

async function promptLocalConfirmation(message) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${message} [y/N]: `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

async function runExecutionJob({
  apiUrl = 'http://localhost:6700',
  jobId,
  token,
  repoDir = process.cwd(),
  envFile,
  awsRegion,
  signingSecret = process.env.BLUEOPS_SIGNING_SECRET,
  autoConfirmLocal = false,
  skipToolCheck = false,
  confirmLocalFn = promptLocalConfirmation,
  secretPromptFn,
  clientImpl,
  spawnImpl,
  logger = console
} = {}) {
  if (!jobId || !token) {
    throw new Error('jobId and token are required');
  }

  const resolvedRepoDir = path.resolve(repoDir);
  if (!fs.existsSync(resolvedRepoDir)) {
    throw new Error(`Workspace directory does not exist: ${resolvedRepoDir}`);
  }

  const client =
    clientImpl ||
    createRunnerClient({
      apiUrl,
      jobId,
      token
    });

  // 1. Claim job & verify manifest contract + HMAC signature
  const claimed = await client.claimJob();
  const parsedManifest = ExecutionJobSchema.safeParse(claimed.manifest);
  if (!parsedManifest.success) {
    throw new RunnerSecurityError(
      'INVALID_MANIFEST',
      `Received invalid ExecutionJob manifest: ${parsedManifest.error.issues
        .map((i) => i.message)
        .join('; ')}`
    );
  }
  const manifest = parsedManifest.data;

  if (!verifyManifestSignature(claimed.manifest, claimed.manifestSignature, signingSecret)) {
    throw new RunnerSecurityError(
      'MANIFEST_SIGNATURE_INVALID',
      'ExecutionJob manifest HMAC signature verification failed'
    );
  }

  // 2. Check required local tools before writing/running
  if (!skipToolCheck) {
    const toolStatus = await checkLocalTools({
      target: manifest.target,
      cwd: resolvedRepoDir,
      ...(spawnImpl ? { spawnImpl } : {})
    });
    if (!toolStatus.ok) {
      throw new Error(
        `Missing local prerequisites for '${manifest.target}': ${toolStatus.missing.join(', ')}`
      );
    }
  }

  // 3. Download and verify artifacts (SHA-256)
  const artifacts = await client.getArtifacts();
  writeVerifiedArtifacts(resolvedRepoDir, manifest, artifacts);

  // 4. Prepare local secrets/env files (values never leave workstation)
  let effectiveRegion = awsRegion || 'us-east-1';
  if (manifest.target === 'terraform-aws') {
    const tfPrep = await prepareLocalTerraformVars({
      repoDir: resolvedRepoDir,
      envFile,
      awsRegionOverride: awsRegion,
      ...(secretPromptFn !== undefined ? { promptFn: secretPromptFn } : {})
    });
    effectiveRegion = tfPrep.awsRegion;
  } else if (manifest.target === 'docker') {
    await prepareLocalDockerEnv({
      repoDir: resolvedRepoDir,
      envFile,
      ...(secretPromptFn !== undefined ? { promptFn: secretPromptFn } : {})
    });
  }

  const localEnvMap = {
    ...loadLocalEnvMap({ repoDir: resolvedRepoDir, envFile }),
    ...process.env
  };

  const resolvedAwsCredEnv =
    manifest.target === 'terraform-aws'
      ? await resolveLocalAwsEnv({
          cwd: resolvedRepoDir,
          ...(spawnImpl ? { spawnImpl } : {}),
          baseEnv: process.env
        })
      : {};

  const stepEnv = {
    ...process.env,
    ...resolvedAwsCredEnv,
    ...(manifest.target === 'terraform-aws' && !process.env.AWS_REGION
      ? { AWS_REGION: effectiveRegion }
      : {}),
    ...(manifest.target === 'terraform-aws' && !process.env.AWS_DEFAULT_REGION
      ? { AWS_DEFAULT_REGION: effectiveRegion }
      : {})
  };

  // 5. Connect live WebSocket log stream (best-effort; REST remains authoritative)
  let wsConn = null;
  try {
    wsConn = await client.connectWebSocket();
  } catch {
    wsConn = null;
  }

  let currentStepId = null;
  let currentJobStatus = 'claimed';
  let planUploaded = false;
  let confirmedLocally = autoConfirmLocal;
  let ecrUrlsByTfId = {};

  function streamLog(stream, chunk, stepId) {
    if (stream === 'stderr') {
      logger.error?.(chunk.trimEnd());
    } else {
      logger.log?.(chunk.trimEnd());
    }
    if (wsConn) {
      wsConn.sendLog({ stream, chunk, stepId });
    }
  }

  const hasAnyConfirmStep = manifest.steps.some((s) => s.requiresConfirmation);
  if (!hasAnyConfirmStep) {
    await client.updateStatus({ status: 'running', currentStep: manifest.steps[0]?.id || null });
    currentJobStatus = 'running';
  }

  try {
    for (const step of manifest.steps) {
      currentStepId = step.id;

      // Handle confirmation gate before the first confirmation-required step
      if (step.requiresConfirmation) {
        if (!planUploaded && currentJobStatus === 'claimed') {
          const isDestroy = step.action === 'terraform_destroy' || step.action === 'docker_compose_down';
          const fallbackPlan = {
            formatVersion: 1,
            create: [],
            update: [],
            destroy: isDestroy
              ? [
                  {
                    address: `${manifest.target}.managed_resources`,
                    type: manifest.target,
                    name: 'managed_resources',
                    action: 'delete'
                  }
                ]
              : [],
            unchangedCount: 0,
            hasDestructiveChanges: isDestroy
          };
          await client.submitPlan(fallbackPlan);
          planUploaded = true;
          currentJobStatus = 'awaiting_confirmation';
        }

        if (currentJobStatus === 'awaiting_confirmation') {
          logger.log?.('Waiting for confirmation in BlueOps UI (POST /confirm)...');
          const outcome = await client.waitForConfirmation({ wsConn });
          if (outcome === 'cancelled') {
            logger.log?.('Deployment job was cancelled by user.');
            return { status: 'cancelled', jobId: manifest.jobId };
          }
          currentJobStatus = 'running';
        }

        if (!confirmedLocally) {
          const okLocal = await confirmLocalFn(
            `Confirm local execution starting at step '${step.id}' (${step.action})?`
          );
          if (!okLocal) {
            throw new Error('Execution declined by user at local confirmation prompt');
          }
          confirmedLocally = true;
        }
      }

      await client.updateStatus({
        status: currentJobStatus,
        currentStep: step.id
      });

      streamLog('stdout', `[blueops-runner] Running step '${step.id}' (${step.action})...\n`, step.id);

      const stepContext = { awsRegion: effectiveRegion };
      if (step.action === 'docker_build' || step.action === 'docker_push') {
        const compId = String(step.args?.componentId || '');
        const repoUrl = ecrUrlsByTfId[tfId(compId)];
        if (repoUrl) {
          stepContext.imageTag = `${repoUrl}:latest`;
        }
        if (step.action === 'docker_build' && step.args?.buildArgKeys) {
          stepContext.buildArgs = localEnvMap;
        }
      } else if (step.action === 'aws_ecr_login') {
        const firstUrl = Object.values(ecrUrlsByTfId)[0];
        if (!firstUrl) {
          throw new Error('ECR repository URL not found in terraform.tfstate after tf_apply_ecr');
        }
        const registryHost = firstUrl.split('/')[0];
        stepContext.registryHost = registryHost;
        const ecrRegionMatch = registryHost.match(/\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com$/i);
        if (ecrRegionMatch) {
          stepContext.awsRegion = ecrRegionMatch[1];
        }
      }

      const result = await executeAllowlistedStep(step, {
        baseDir: resolvedRepoDir,
        context: stepContext,
        env: stepEnv,
        ...(spawnImpl ? { spawnImpl } : {}),
        onStdout: (chunk) => streamLog('stdout', chunk, step.id),
        onStderr: (chunk) => streamLog('stderr', chunk, step.id)
      });

      if (step.action === 'terraform_show_plan') {
        const summary = parseTerraformPlanJson(result.stdout);
        logger.log?.(formatPlanSummary(summary));
        await client.submitPlan(summary);
        planUploaded = true;
        currentJobStatus = 'awaiting_confirmation';
      }

      if (step.action === 'terraform_apply_target') {
        ecrUrlsByTfId = readEcrRepositoriesFromState(
          path.join(resolvedRepoDir, 'terraform', 'terraform.tfstate')
        );
      }
    }

    let outputs = null;
    try {
      outputs = await collectDeploymentOutputs({
        manifest,
        resolvedRepoDir,
        effectiveRegion,
        localEnvMap,
        stepEnv,
        spawnImpl
      });
    } catch {
      outputs = null;
    }

    if (outputs?.primaryUrl) {
      streamLog('stdout', `[blueops-runner] Live access URL: ${outputs.primaryUrl}\n`);
    } else if (outputs?.note) {
      streamLog('stdout', `[blueops-runner] ${outputs.note}\n`);
    }

    const finished = await client.updateStatus({
      status: 'succeeded',
      ...(outputs ? { outputs } : {})
    });
    streamLog('stdout', `[blueops-runner] Job '${manifest.jobId}' succeeded.\n`);
    return finished;
  } catch (err) {
    try {
      await client.updateStatus({
        status: 'failed',
        failedStep: currentStepId || 'unknown',
        errorMessage: err.message
      });
    } catch {
      // preserve original error if status upload also fails
    }
    throw err;
  } finally {
    if (wsConn) {
      await wsConn.close();
    }
  }
}

module.exports = {
  runExecutionJob,
  writeVerifiedArtifacts,
  verifyManifestSignature,
  sha256Normalized
};
