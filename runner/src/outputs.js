const fs = require('node:fs');
const path = require('node:path');
const { executeAllowlistedStep, runSpawn } = require('./executor');

function parseTerraformOutputsJson(rawStdout) {
  if (!rawStdout || typeof rawStdout !== 'string') return null;
  const trimmed = rawStdout.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function resolveEnvTemplatePort(rawPortExpr, envMap = {}) {
  const str = String(rawPortExpr || '').trim();
  if (/^\d+$/.test(str)) {
    return Number(str);
  }
  const match = str.match(/^\$\{([A-Z0-9_]+):-(\d+)\}$/);
  if (match) {
    const [, key, fallback] = match;
    const envVal = envMap?.[key];
    if (envVal && /^\d+$/.test(String(envVal).trim())) {
      return Number(String(envVal).trim());
    }
    return Number(fallback);
  }
  return null;
}

function extractComposeEndpoints(composeContent, envMap = {}) {
  if (!composeContent || typeof composeContent !== 'string') return [];

  const endpoints = [];
  let inServices = false;
  let currentService = null;
  let inPorts = false;

  for (const rawLine of composeContent.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;

    if (/^services:\s*$/.test(rawLine)) {
      inServices = true;
      currentService = null;
      inPorts = false;
      continue;
    }

    if (/^[a-zA-Z0-9_-]+:\s*$/.test(rawLine)) {
      inServices = false;
      currentService = null;
      inPorts = false;
      continue;
    }

    if (!inServices) continue;

    const svcMatch = rawLine.match(/^  ([a-zA-Z0-9_-]+):\s*$/);
    if (svcMatch) {
      currentService = svcMatch[1];
      inPorts = false;
      continue;
    }

    if (/^    ports:\s*$/.test(rawLine)) {
      inPorts = true;
      continue;
    }

    if (/^    [a-zA-Z0-9_-]+:/.test(rawLine)) {
      inPorts = false;
      continue;
    }

    if (inPorts && currentService) {
      const portLine = rawLine.match(/^\s*-\s*["']?(.+):(\d+)["']?\s*$/);
      if (portLine) {
        const hostPort = resolveEnvTemplatePort(portLine[1], envMap);
        if (hostPort && hostPort >= 1 && hostPort <= 65535) {
          const url = hostPort === 80 ? 'http://localhost' : `http://localhost:${hostPort}`;
          endpoints.push({
            id: currentService,
            label: currentService === 'web' || currentService === 'frontend' ? 'Website' : currentService,
            url
          });
        }
      }
    }
  }

  return endpoints;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runAwsJson(args, { spawnImpl, cwd, env }) {
  try {
    const res = await runSpawn({
      binary: 'aws',
      args,
      cwd,
      env,
      ...(spawnImpl ? { spawnImpl } : {}),
      captureStdout: true
    });
    const trimmed = String(res?.stdout || '').trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

async function resolveEcsPublicIp({
  clusterName,
  serviceName,
  region,
  spawnImpl,
  cwd,
  env,
  maxAttempts = 3,
  retryDelayMs = 2000
}) {
  if (!clusterName || !serviceName) return null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const listRes = await runAwsJson(
      [
        'ecs',
        'list-tasks',
        '--cluster',
        clusterName,
        '--service-name',
        serviceName,
        '--desired-status',
        'RUNNING',
        '--region',
        region,
        '--output',
        'json'
      ],
      { spawnImpl, cwd, env }
    );

    const taskArns = Array.isArray(listRes?.taskArns) ? listRes.taskArns : [];
    if (taskArns.length > 0) {
      const descRes = await runAwsJson(
        [
          'ecs',
          'describe-tasks',
          '--cluster',
          clusterName,
          '--tasks',
          taskArns[0],
          '--region',
          region,
          '--output',
          'json'
        ],
        { spawnImpl, cwd, env }
      );

      const task = descRes?.tasks?.[0];
      const attachments = Array.isArray(task?.attachments) ? task.attachments : [];
      let eniId = null;
      for (const att of attachments) {
        const details = Array.isArray(att?.details) ? att.details : [];
        const found = details.find((d) => d.name === 'networkInterfaceId');
        if (found?.value) {
          eniId = found.value;
          break;
        }
      }

      if (eniId) {
        const eniRes = await runAwsJson(
          [
            'ec2',
            'describe-network-interfaces',
            '--network-interface-ids',
            eniId,
            '--region',
            region,
            '--output',
            'json'
          ],
          { spawnImpl, cwd, env }
        );
        const publicIp = eniRes?.NetworkInterfaces?.[0]?.Association?.PublicIp;
        if (typeof publicIp === 'string' && publicIp.length > 0) {
          return publicIp;
        }
      }
    }

    if (attempt < maxAttempts && !spawnImpl && retryDelayMs > 0) {
      await sleep(retryDelayMs);
    }
  }

  return null;
}

async function collectDeploymentOutputs({
  manifest,
  resolvedRepoDir,
  effectiveRegion = 'us-east-1',
  localEnvMap = {},
  stepEnv = process.env,
  spawnImpl
}) {
  const isDestroy = Array.isArray(manifest?.steps)
    ? manifest.steps.some(
        (s) => s.action === 'terraform_destroy' || s.action === 'docker_compose_down'
      )
    : false;
  if (isDestroy) return null;

  if (manifest?.target === 'docker') {
    const composePath = path.join(resolvedRepoDir, 'docker', 'docker-compose.yml');
    if (!fs.existsSync(composePath)) return null;
    const content = fs.readFileSync(composePath, 'utf8');
    const endpoints = extractComposeEndpoints(content, localEnvMap);
    if (endpoints.length === 0) return null;
    return {
      primaryUrl: endpoints[0].url,
      endpoints,
      note: 'Running locally on your computer with Docker.'
    };
  }

  if (manifest?.target === 'terraform-aws') {
    let tfOutputRes;
    try {
      tfOutputRes = await executeAllowlistedStep(
        {
          id: 'tf_output',
          action: 'terraform_output',
          workingDir: 'terraform',
          requiresConfirmation: false,
          args: {}
        },
        {
          baseDir: resolvedRepoDir,
          env: stepEnv,
          ...(spawnImpl ? { spawnImpl } : {}),
          captureStdout: true
        }
      );
    } catch {
      return null;
    }

    const tfOutputs = parseTerraformOutputsJson(tfOutputRes?.stdout);
    if (!tfOutputs) return null;

    const albDnsName =
      typeof tfOutputs.alb_dns_name?.value === 'string' && tfOutputs.alb_dns_name.value
        ? tfOutputs.alb_dns_name.value
        : undefined;
    const explicitAppUrl =
      typeof tfOutputs.app_url?.value === 'string' && tfOutputs.app_url.value
        ? tfOutputs.app_url.value
        : undefined;

    if (explicitAppUrl || albDnsName) {
      const primaryUrl = explicitAppUrl || `http://${albDnsName}`;
      return {
        primaryUrl,
        ...(albDnsName ? { albDnsName } : {}),
        endpoints: [{ id: 'primary', label: 'Website Address', url: primaryUrl }],
        note: 'Your site is behind an AWS Load Balancer — this link stays the same even when your app restarts.'
      };
    }

    const clusterName = tfOutputs.ecs_cluster_name?.value;
    const serviceMap = tfOutputs.ecs_service_names?.value;
    const publicServiceId = tfOutputs.public_service_id?.value;
    const portVal = Number(tfOutputs.public_service_port?.value);
    const port = Number.isInteger(portVal) && portVal > 0 ? portVal : 80;

    let serviceName = null;
    if (serviceMap && typeof serviceMap === 'object') {
      serviceName =
        (publicServiceId && serviceMap[publicServiceId]) || Object.values(serviceMap)[0] || null;
    }

    if (clusterName && serviceName) {
      const publicIp = await resolveEcsPublicIp({
        clusterName: String(clusterName),
        serviceName: String(serviceName),
        region: effectiveRegion,
        spawnImpl,
        cwd: resolvedRepoDir,
        env: stepEnv
      });

      if (publicIp) {
        const primaryUrl = port === 80 ? `http://${publicIp}` : `http://${publicIp}:${port}`;
        return {
          primaryUrl,
          publicIp,
          port,
          endpoints: [
            {
              id: String(publicServiceId || 'app'),
              label: 'Direct IP Address',
              url: primaryUrl
            }
          ],
          note: 'Low-cost direct IP mode: this IP works immediately, though it can change if the server restarts.'
        };
      }

      return {
        port,
        endpoints: [],
        note: 'Your server is finishing startup on AWS. Check AWS ECS in ~30 seconds to see its public IP.'
      };
    }
  }

  return null;
}

module.exports = {
  parseTerraformOutputsJson,
  extractComposeEndpoints,
  resolveEcsPublicIp,
  collectDeploymentOutputs
};
