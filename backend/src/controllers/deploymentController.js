const fs = require('node:fs');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { prisma } = require('../config/db');
const defaultDeploymentService = require('../services/DeploymentService');
const { parseVersionParam } = require('./blueprintController');
const ApiError = require('../utils/ApiError');

const DEFAULT_RUNNER_BUNDLE_PATH = path.resolve(
  __dirname,
  '../../../runner/dist/blueops-runner.cjs'
);

function createDeploymentController({
  db = prisma,
  deploymentService = defaultDeploymentService,
  runnerBundlePath = DEFAULT_RUNNER_BUNDLE_PATH
} = {}) {
  async function assertProjectOwner(projectId, userId) {
    const project = await db.project.findUnique({
      where: { id: projectId },
      select: { id: true, ownerId: true }
    });

    if (!project) {
      throw new ApiError(404, `Project not found with id of ${projectId}`);
    }
    if (project.ownerId !== userId) {
      throw new ApiError(403, 'Not authorized to access this project');
    }
    return project;
  }

  const createDeploymentJob = async (req, res) => {
    const { projectId, version: rawVersion } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const version = parseVersionParam(rawVersion);
    const target = req.body?.target || 'terraform-aws';
    const mode = req.body?.mode || 'deploy';

    const job = await deploymentService.createExecutionJob(projectId, version, { target, mode });

    res.status(201).json({
      success: true,
      message: `Execution job created for Blueprint v${version} (${target}, ${mode})`,
      data: job
    });
  };

  const listDeployments = async (req, res) => {
    const { projectId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const jobs = await deploymentService.listDeployments(projectId);

    res.status(200).json({
      success: true,
      message: 'Deployment history retrieved',
      data: jobs
    });
  };

  const getDeployment = async (req, res) => {
    const { projectId, jobId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const job = await deploymentService.getDeployment(projectId, jobId);

    res.status(200).json({
      success: true,
      message: 'Deployment job retrieved',
      data: job
    });
  };

  const issueRunnerToken = async (req, res) => {
    const { projectId, jobId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const tokenPayload = await deploymentService.issueRunnerToken(projectId, jobId, req.user.id);

    res.status(200).json({
      success: true,
      message: 'Short-lived runner token issued',
      data: tokenPayload
    });
  };

  const confirmDeploymentJob = async (req, res) => {
    const { projectId, jobId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const job = await deploymentService.confirmJob(projectId, jobId);

    res.status(200).json({
      success: true,
      message: `Deployment job '${jobId}' confirmed for execution`,
      data: job
    });
  };

  const cancelDeploymentJob = async (req, res) => {
    const { projectId, jobId } = req.params;
    await assertProjectOwner(projectId, req.user.id);

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : undefined;
    const job = await deploymentService.cancelJob(projectId, jobId, { reason });

    res.status(200).json({
      success: true,
      message: `Deployment job '${jobId}' cancelled`,
      data: job
    });
  };

  const getRunnerJobStatus = async (req, res) => {
    const job = await deploymentService.getDeployment(req.runner.projectId, req.runner.jobId);
    res.status(200).json({
      success: true,
      message: 'Runner job status retrieved',
      data: {
        id: job.id,
        projectId: job.projectId,
        target: job.target,
        status: job.status,
        currentStep: job.currentStep || null,
        failedStep: job.failedStep || null,
        errorMessage: job.errorMessage || null,
        planSummary: job.planSummary || null,
        startedAt: job.startedAt || null,
        finishedAt: job.finishedAt || null
      }
    });
  };

  const claimRunnerJob = async (req, res) => {
    const claimed = await deploymentService.claimJob(req.runner.jobId);
    res.status(200).json({
      success: true,
      message: `Execution job '${req.runner.jobId}' claimed`,
      data: claimed
    });
  };

  const getRunnerJobArtifacts = async (req, res) => {
    const artifacts = await deploymentService.getJobArtifacts(req.runner.jobId);
    res.status(200).json({
      success: true,
      message: `Artifacts retrieved for execution job '${req.runner.jobId}'`,
      data: artifacts
    });
  };

  const submitRunnerPlan = async (req, res) => {
    const job = await deploymentService.submitPlan(req.runner.jobId, req.body);
    res.status(200).json({
      success: true,
      message: 'Dry-run deployment plan uploaded; awaiting user confirmation',
      data: job
    });
  };

  const updateRunnerJobStatus = async (req, res) => {
    const { status, currentStep, failedStep, errorMessage, logsAppend, outputs } = req.body || {};
    const job = await deploymentService.updateRunnerStatus(req.runner.jobId, {
      status,
      currentStep,
      failedStep,
      errorMessage,
      logsAppend,
      outputs
    });
    res.status(200).json({
      success: true,
      message: `Runner job status updated to '${job.status}'`,
      data: job
    });
  };

  const downloadRunnerCli = async (req, res) => {
    if (!fs.existsSync(runnerBundlePath)) {
      throw new ApiError(
        503,
        'BlueOps Runner bundle is not built yet. Run "npm run build:runner" on the server.'
      );
    }

    const bundleContent = fs.readFileSync(runnerBundlePath);
    const zip = new AdmZip();

    zip.addFile('blueops-runner/blueops-runner.cjs', bundleContent, '', 0o755);
    zip.addFile(
      'blueops-runner/blueops-runner',
      Buffer.from('#!/usr/bin/env sh\nexec node "$(dirname "$0")/blueops-runner.cjs" "$@"\n', 'utf8'),
      '',
      0o755
    );
    zip.addFile(
      'blueops-runner/blueops-runner.cmd',
      Buffer.from('@echo off\r\nnode "%~dp0\\blueops-runner.cjs" %*\r\n', 'utf8')
    );
    zip.addFile(
      'blueops-runner/README.txt',
      Buffer.from(
        [
          'BlueOps Runner CLI (v1.0.0)',
          '===========================',
          'Air-gapped local deployment agent. Cloud credentials never leave your machine.',
          '',
          'Prerequisites:',
          '  - Node.js >= 20',
          '  - Target tools: Docker Desktop / Engine (for docker) or Terraform + AWS CLI (for terraform-aws)',
          '',
          'Quick Start:',
          '  1. Extract this zip folder.',
          '  2. Verify local tools:',
          '       node blueops-runner/blueops-runner.cjs check --target all',
          '  3. Copy your job command from the BlueOps Deployments page and run:',
          '       node blueops-runner/blueops-runner.cjs run --job <JOB_ID> --token <TOKEN> --api http://localhost:6700',
          '',
          'On macOS/Linux you can also execute ./blueops-runner/blueops-runner directly.',
          ''
        ].join('\n'),
        'utf8'
      )
    );

    const zipBuffer = zip.toBuffer();
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="blueops-runner-cli.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.status(200).send(zipBuffer);
  };

  return {
    createDeploymentJob,
    listDeployments,
    getDeployment,
    issueRunnerToken,
    confirmDeploymentJob,
    cancelDeploymentJob,
    getRunnerJobStatus,
    claimRunnerJob,
    getRunnerJobArtifacts,
    submitRunnerPlan,
    updateRunnerJobStatus,
    downloadRunnerCli
  };
}

const defaultController = createDeploymentController();

module.exports = {
  ...defaultController,
  createDeploymentController
};
