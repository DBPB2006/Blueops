/**
 * HCL Formatting & Injection-Safety Helpers
 */

const UNSAFE_HCL_REGEX = /[\r\n\0]/;

function tfId(id) {
  return String(id).replace(/[^a-zA-Z0-9_]/g, '_');
}

function hclString(value) {
  const str = String(value);
  if (UNSAFE_HCL_REGEX.test(str)) {
    throw new Error('HCL string values cannot contain newlines or null bytes');
  }
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$\{/g, '$${')
    .replace(/%\{/g, '%%{');
  return `"${escaped}"`;
}

function hclSlug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'blueops';
}

/**
 * Formats an HCL-interpolated resource identifier safely truncated within AWS limits
 * without introducing trailing or consecutive hyphens before the suffix.
 */
function awsResourceName(prefixMaxLen, suffix, maxTotalLen, fallbackSuffix = 'res') {
  const maxSuffixLen = Math.max(1, maxTotalLen - prefixMaxLen - 1);
  const safeSuffix = hclSlug(suffix).slice(0, maxSuffixLen).replace(/-+$/g, '') || fallbackSuffix;
  return `\${trimsuffix(substr(var.project_name, 0, ${prefixMaxLen}), "-")}-${safeSuffix}`;
}

module.exports = {
  tfId,
  hclString,
  hclSlug,
  awsResourceName
};
