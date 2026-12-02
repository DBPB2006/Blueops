const { checkLocalTools } = require('./tools');
const { runExecutionJob } = require('./runner');

const HELP_TEXT = `
BlueOps Runner CLI (Air-Gapped Local Execution Agent)

Usage:
  blueops-runner check [--target terraform-aws|docker|all]
  blueops-runner run --job <jobId> --token <runnerToken> [options]

Options:
  --api <url>              Control Plane API URL (default: http://localhost:6700)
  --job <jobId>            ExecutionJob ID to claim and run
  --token <token>          Short-lived Runner JWT issued by Control Plane
  --repo-dir <path>        Local repository root directory (default: .)
  --env-file <path>        Optional local .env file for secret/build-arg injection
  --region <awsRegion>     AWS region override (default: us-east-1 or .env)
  --signing-secret <sec>   Optional HMAC secret to verify manifestSignature
  --auto-confirm-local     Skip secondary local terminal y/N prompt after UI confirm
  --help                   Show this help message
`.trim();

function parseCliArgs(argv) {
  const args = argv.slice(2);
  const positionals = [];
  const flags = {};

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }

    const stripped = token.slice(2);
    if (stripped.includes('=')) {
      const idx = stripped.indexOf('=');
      flags[stripped.slice(0, idx)] = stripped.slice(idx + 1);
    } else if (
      stripped === 'help' ||
      stripped === 'auto-confirm-local' ||
      stripped === 'skip-tool-check'
    ) {
      flags[stripped] = true;
    } else {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for flag --${stripped}`);
      }
      flags[stripped] = next;
      i += 1;
    }
  }

  return {
    command: positionals[0] || (flags.help ? 'help' : ''),
    flags
  };
}

async function main(argv = process.argv) {
  const { command, flags } = parseCliArgs(argv);

  if (!command || command === 'help' || flags.help) {
    console.log(HELP_TEXT);
    return 0;
  }

  if (command === 'check') {
    const result = await checkLocalTools({ target: flags.target || 'all' });
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  if (command === 'run') {
    await runExecutionJob({
      apiUrl: flags.api || process.env.BLUEOPS_API_URL || 'http://localhost:6700',
      jobId: flags.job || process.env.BLUEOPS_JOB_ID,
      token: flags.token || process.env.BLUEOPS_RUNNER_TOKEN,
      repoDir: flags['repo-dir'] || '.',
      envFile: flags['env-file'],
      awsRegion: flags.region,
      signingSecret: flags['signing-secret'] || process.env.BLUEOPS_SIGNING_SECRET,
      autoConfirmLocal: Boolean(flags['auto-confirm-local']),
      skipToolCheck: Boolean(flags['skip-tool-check'])
    });
    return 0;
  }

  throw new Error(`Unknown command '${command}'. Run with --help for usage.`);
}

module.exports = {
  parseCliArgs,
  main,
  HELP_TEXT
};
