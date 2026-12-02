const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const AdmZip = require('adm-zip');
const ApiError = require('../utils/ApiError');

const execFileAsync = promisify(execFile);

const DEFAULT_MAX_ZIP_UPLOAD_BYTES =
  Number(process.env.MAX_ZIP_UPLOAD_MB || 100) * 1024 * 1024;
const DEFAULT_MAX_EXTRACTED_BYTES =
  Number(process.env.MAX_EXTRACTED_MB || 150) * 1024 * 1024;
const DEFAULT_MAX_EXTRACTED_FILES = 5000;
const DEFAULT_MAX_GIT_TREE_BYTES =
  Number(process.env.MAX_GIT_TREE_MB || 200) * 1024 * 1024;
const DEFAULT_GIT_CLONE_TIMEOUT_MS = 30000;

const SKIPPED_ARCHIVE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '__MACOSX'
]);

const SAFE_BRANCH_REGEX = /^[a-zA-Z0-9._/-]{1,120}$/;

function isPrivateOrLoopbackIp(ip) {
  if (!ip) return true;
  const normalized = ip.replace(/^::ffff:/i, '');
  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts[0] === 127) return true;
    if (parts[0] === 10) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (version === 6) {
    const lower = normalized.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true;
    }
    return false;
  }
  return false;
}

async function validateGitRepoUrl(rawUrl, { lookup = dns.promises.lookup } = {}) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new ApiError(400, 'Repository URL is required');
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 500) {
    throw new ApiError(400, 'Repository URL cannot exceed 500 characters');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(400, 'Repository URL must be a valid http or https URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError(400, 'Only http:// and https:// Git repository URLs are permitted');
  }

  if (parsed.username || parsed.password) {
    throw new ApiError(400, 'Repository URL must not embed credentials');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new ApiError(400, 'Local or internal network repository URLs are not permitted');
  }

  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
    throw new ApiError(400, 'Private or loopback IP repository URLs are not permitted');
  }

  if (!net.isIP(host) && typeof lookup === 'function') {
    try {
      const resolved = await lookup(host, { all: true });
      if (Array.isArray(resolved) && resolved.some((entry) => isPrivateOrLoopbackIp(entry.address))) {
        throw new ApiError(400, 'Repository hostname resolves to a private or loopback IP');
      }
    } catch (err) {
      if (err instanceof ApiError) throw err;
      // Allow DNS failures here so git clone reports the unreachable host cleanly
    }
  }

  return trimmed;
}

function validateBranch(branch) {
  if (branch === undefined || branch === null || branch === '') {
    return undefined;
  }
  if (typeof branch !== 'string') {
    throw new ApiError(400, 'Branch must be a string');
  }
  const trimmed = branch.trim();
  if (
    !SAFE_BRANCH_REGEX.test(trimmed) ||
    trimmed.startsWith('-') ||
    trimmed.includes('..') ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/')
  ) {
    throw new ApiError(400, `Invalid Git branch name '${branch}'`);
  }
  return trimmed;
}

function unwrapSingleRootDir(baseDir) {
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const visible = entries.filter((e) => e.name !== '__MACOSX' && e.name !== '.DS_Store');
  if (visible.length === 1 && visible[0].isDirectory()) {
    return path.join(baseDir, visible[0].name);
  }
  return baseDir;
}

function computeDirectorySize(dirPath, { maxBytes = Infinity } = {}) {
  let totalBytes = 0;
  let fileCount = 0;
  const stack = [dirPath];

  while (stack.length > 0) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIPPED_ARCHIVE_DIRS.has(entry.name)) continue;
        stack.push(path.join(current, entry.name));
      } else if (entry.isFile()) {
        const stat = fs.statSync(path.join(current, entry.name));
        totalBytes += stat.size;
        fileCount += 1;
        if (totalBytes > maxBytes) {
          return { totalBytes, fileCount, exceeded: true };
        }
      }
    }
  }

  return { totalBytes, fileCount, exceeded: false };
}

function isSafeArchiveEntryPath(entryName) {
  if (!entryName || typeof entryName !== 'string') return false;
  if (entryName.includes('\0')) return false;
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false;
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) return false;
  return true;
}

function isSymlinkZipEntry(entry) {
  const unixMode = (entry.header.attr >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function extractZipSafely(zipInput, destDir, options = {}) {
  const maxBytes = options.maxExtractedBytes || DEFAULT_MAX_EXTRACTED_BYTES;
  const maxFiles = options.maxExtractedFiles || DEFAULT_MAX_EXTRACTED_FILES;

  const zip = new AdmZip(zipInput);
  const entries = zip.getEntries();

  const resolvedDest = path.resolve(destDir);
  let extractedBytes = 0;
  let extractedFiles = 0;
  const skippedDirectories = new Set();

  for (const entry of entries) {
    const rawName = entry.entryName;
    if (!isSafeArchiveEntryPath(rawName)) {
      throw new ApiError(400, `Unsafe archive path '${rawName}' rejected (zip-slip protection)`);
    }

    if (isSymlinkZipEntry(entry)) {
      throw new ApiError(400, `Archive symlink '${rawName}' is not permitted`);
    }

    const cleanRelative = rawName.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    if (!cleanRelative || cleanRelative === '.') continue;

    const segments = cleanRelative.split('/').filter(Boolean);
    const skippedSegment = segments.find((seg) => SKIPPED_ARCHIVE_DIRS.has(seg));
    if (skippedSegment) {
      skippedDirectories.add(skippedSegment);
      continue;
    }

    const targetPath = path.resolve(resolvedDest, cleanRelative);
    if (targetPath !== resolvedDest && !targetPath.startsWith(resolvedDest + path.sep)) {
      throw new ApiError(400, `Archive path escapes destination directory: '${rawName}'`);
    }

    if (entry.isDirectory) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    extractedFiles += 1;
    if (extractedFiles > maxFiles) {
      throw new ApiError(413, `Archive exceeds maximum file limit (${maxFiles} files)`);
    }

    const declaredSize = Number(entry.header?.size || 0);
    if (extractedBytes + declaredSize > maxBytes) {
      throw new ApiError(
        413,
        `Extracted source exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`
      );
    }

    const data = entry.getData();
    extractedBytes += data.length;
    if (extractedBytes > maxBytes) {
      throw new ApiError(
        413,
        `Extracted source exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`
      );
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, data);
  }

  return {
    scanDir: unwrapSingleRootDir(resolvedDest),
    extractedFiles,
    extractedBytes,
    skippedDirectories: Array.from(skippedDirectories).sort()
  };
}

function createIngestionService({
  execGit = execFileAsync,
  lookup = dns.promises.lookup,
  maxZipUploadBytes = DEFAULT_MAX_ZIP_UPLOAD_BYTES,
  maxExtractedBytes = DEFAULT_MAX_EXTRACTED_BYTES,
  maxExtractedFiles = DEFAULT_MAX_EXTRACTED_FILES,
  maxGitTreeBytes = DEFAULT_MAX_GIT_TREE_BYTES,
  gitTimeoutMs = DEFAULT_GIT_CLONE_TIMEOUT_MS
} = {}) {
  async function withGitRepo(repoUrl, options = {}, handler) {
    if (typeof options === 'function') {
      handler = options;
      options = {};
    }

    const validatedUrl = await validateGitRepoUrl(repoUrl, { lookup });
    const branch = validateBranch(options.branch);
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blueops-git-'));
    const repoDir = path.join(tempRoot, 'repo');

    try {
      const args = ['clone', '--depth', '1', '--single-branch'];
      if (branch) {
        args.push('--branch', branch);
      }
      args.push('--', validatedUrl, repoDir);

      try {
        await execGit('git', args, {
          shell: false,
          timeout: gitTimeoutMs,
          maxBuffer: 1024 * 1024,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: '0'
          }
        });
      } catch (err) {
        const stderr = String(err?.stderr || err?.message || '').trim();
        throw new ApiError(
          422,
          `Failed to clone Git repository: ${stderr || 'check repository URL and branch visibility'}`
        );
      }

      fs.rmSync(path.join(repoDir, '.git'), { recursive: true, force: true });

      const sizeCheck = computeDirectorySize(repoDir, { maxBytes: maxGitTreeBytes });
      if (sizeCheck.exceeded) {
        throw new ApiError(
          413,
          `Cloned repository exceeds ${Math.round(maxGitTreeBytes / (1024 * 1024))} MB source size limit`
        );
      }

      const sourceMeta = {
        type: 'git',
        location: validatedUrl,
        ...(branch ? { branch } : {}),
        scannedAt: new Date().toISOString()
      };

      return await handler(repoDir, sourceMeta, { warnings: [] });
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }

  async function withZipArchive(zipInput, { originalName = 'upload.zip', tempFilePath = null } = {}, handler) {
    if (typeof originalName === 'function') {
      handler = originalName;
      originalName = 'upload.zip';
    }

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'blueops-zip-'));
    const extractDir = path.join(tempRoot, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });

    try {
      const inputTarget = tempFilePath || zipInput;
      if (!inputTarget) {
        throw new ApiError(400, 'Zip archive file is required');
      }

      let extracted;
      try {
        extracted = extractZipSafely(inputTarget, extractDir, {
          maxExtractedBytes,
          maxExtractedFiles
        });
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError(400, `Invalid or corrupted zip archive: ${err.message}`);
      }

      const warnings = [];
      if (extracted.skippedDirectories.length > 0) {
        warnings.push(
          `Skipped non-source directories during extraction: ${extracted.skippedDirectories.join(', ')}`
        );
      }

      const sourceMeta = {
        type: 'zip',
        location: path.basename(String(originalName || 'upload.zip')),
        scannedAt: new Date().toISOString()
      };

      return await handler(extracted.scanDir, sourceMeta, { warnings });
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
      if (tempFilePath) {
        fs.rmSync(tempFilePath, { force: true });
      }
    }
  }

  return {
    maxZipUploadBytes,
    withGitRepo,
    withZipArchive
  };
}

const defaultService = createIngestionService();

module.exports = {
  ...defaultService,
  createIngestionService,
  validateGitRepoUrl,
  validateBranch,
  extractZipSafely,
  isPrivateOrLoopbackIp,
  isSafeArchiveEntryPath,
  SKIPPED_ARCHIVE_DIRS,
  DEFAULT_MAX_ZIP_UPLOAD_BYTES
};
