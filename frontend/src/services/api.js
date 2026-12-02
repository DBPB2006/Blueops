const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:6700/api';

export class ApiError extends Error {
  constructor(message, { status = 500, code = null, details = null, data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.data = data;
  }
}

export function getApiUrl() {
  return API_URL;
}

export function getApiOrigin() {
  try {
    const parsed = new URL(API_URL);
    return parsed.origin;
  } catch {
    return typeof window !== 'undefined' ? window.location.origin : 'http://localhost:6700';
  }
}

export function getRunnerDownloadUrl() {
  return `${API_URL}/runner/download`;
}

export function getAuthToken() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('token');
}

export function getCurrentUser() {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('user');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setAuthSession({ token, user }) {
  if (typeof window === 'undefined') return;
  if (token) {
    localStorage.setItem('token', token);
  }
  if (user) {
    localStorage.setItem('user', JSON.stringify(user));
  }
  window.dispatchEvent(new Event('blueops-auth-changed'));
}

export function clearAuthSession() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  localStorage.removeItem('currentProjectId');
  window.dispatchEvent(new Event('blueops-auth-changed'));
  window.dispatchEvent(new Event('blueops-project-changed'));
}

export function getCurrentProjectId() {
  if (typeof window === 'undefined') return null;
  const val = localStorage.getItem('currentProjectId');
  if (
    !val ||
    val === 'undefined' ||
    val === 'null' ||
    val === 'mock-project-id' ||
    /^[0-9a-f]{24}$/i.test(val)
  ) {
    return null;
  }
  return val;
}

export function setCurrentProjectId(projectId) {
  if (typeof window === 'undefined') return;
  if (projectId) {
    localStorage.setItem('currentProjectId', projectId);
  } else {
    localStorage.removeItem('currentProjectId');
  }
  window.dispatchEvent(new Event('blueops-project-changed'));
}

export async function fetchApi(endpoint, options = {}) {
  const token = getAuthToken();
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers,
  });

  if (response.status === 204) {
    return null;
  }

  let payload;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json();
  } else {
    const text = await response.text();
    payload = text ? { message: text } : null;
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      !endpoint.startsWith('/auth/login') &&
      !endpoint.startsWith('/auth/register')
    ) {
      clearAuthSession();
    }

    throw new ApiError(payload?.message || `Request failed (${response.status})`, {
      status: response.status,
      code: payload?.code || null,
      details: payload?.details || null,
      data: payload?.data ?? payload,
    });
  }

  return payload && Object.prototype.hasOwnProperty.call(payload, 'data') ? payload.data : payload;
}

// ---------- Auth ----------
export async function loginUser(email, password) {
  const data = await fetchApi('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setAuthSession(data);
  return data;
}

export async function registerUser(email, password) {
  const data = await fetchApi('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  setAuthSession(data);
  return data;
}

export async function logoutUser() {
  try {
    await fetchApi('/auth/logout', { method: 'POST' });
  } catch {
    // Ignore transport failure on logout and clear client session anyway.
  }
  clearAuthSession();
}

export const getCurrentUserMe = () => fetchApi('/auth/me');

// ---------- Projects ----------
export const getProjects = () => fetchApi('/projects');
export const getProject = (projectId) => fetchApi(`/projects/${projectId}`);
export const createProject = (projectData) =>
  fetchApi('/projects', { method: 'POST', body: JSON.stringify(projectData) });
export const updateProject = (projectId, projectData) =>
  fetchApi(`/projects/${projectId}`, { method: 'PATCH', body: JSON.stringify(projectData) });
export const deleteProject = (projectId) =>
  fetchApi(`/projects/${projectId}`, { method: 'DELETE' });

// ---------- Ingestion, Static Analysis & AI Proposals ----------
export const analyzeRepoUrl = (projectId, { repoUrl, branch } = {}) =>
  fetchApi(`/projects/${projectId}/analyze`, {
    method: 'POST',
    body: JSON.stringify({ repoUrl, ...(branch ? { branch } : {}) }),
  });

export const analyzeZipArchive = (projectId, file) => {
  const formData = new FormData();
  formData.append('archive', file);
  return fetchApi(`/projects/${projectId}/analyze`, {
    method: 'POST',
    body: formData,
  });
};

export const getAnalyses = (projectId) => fetchApi(`/projects/${projectId}/analyses`);
export const getLatestAnalysis = (projectId) => fetchApi(`/projects/${projectId}/analyses/latest`);

export const suggestStrategies = (projectId, payload = {}) =>
  fetchApi(`/projects/${projectId}/strategies`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const interpretRequirements = (projectId, payload) =>
  fetchApi(`/projects/${projectId}/requirements/interpret`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const proposeBlueprint = (projectId, payload) =>
  fetchApi(`/projects/${projectId}/blueprints/propose`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

// ---------- Blueprints, Validation, Approval & Artifacts ----------
export const listBlueprints = (projectId) => fetchApi(`/projects/${projectId}/blueprints`);
export const getLatestBlueprint = (projectId) => fetchApi(`/projects/${projectId}/blueprints/latest`);
export const getBlueprintVersion = (projectId, version) =>
  fetchApi(`/projects/${projectId}/blueprints/${version}`);

export const saveBlueprint = (projectId, { definition, layout } = {}) =>
  fetchApi(`/projects/${projectId}/blueprints`, {
    method: 'PUT',
    body: JSON.stringify({ definition, ...(layout !== undefined ? { layout } : {}) }),
  });

export const updateBlueprintLayout = (projectId, version, layout) =>
  fetchApi(`/projects/${projectId}/blueprints/${version}/layout`, {
    method: 'PATCH',
    body: JSON.stringify({ layout }),
  });

export const validateBlueprintRemote = (projectId, version) =>
  fetchApi(`/projects/${projectId}/blueprints/${version}/validate`, {
    method: 'POST',
  });

export const approveBlueprint = (projectId, version, { acknowledgeWarnings = false } = {}) =>
  fetchApi(`/projects/${projectId}/blueprints/${version}/approve`, {
    method: 'POST',
    body: JSON.stringify({ acknowledgeWarnings }),
  });

export const getBlueprintArtifacts = (projectId, version) =>
  fetchApi(`/projects/${projectId}/blueprints/${version}/artifacts`);

// ---------- Execution Jobs & WebSocket Logs ----------
export const createDeploymentJob = (projectId, version, { target = 'terraform-aws', mode = 'deploy' } = {}) =>
  fetchApi(`/projects/${projectId}/blueprints/${version}/jobs`, {
    method: 'POST',
    body: JSON.stringify({ target, mode }),
  });

export const listDeployments = (projectId) => fetchApi(`/projects/${projectId}/deployments`);
export const getDeploymentJob = (projectId, jobId) =>
  fetchApi(`/projects/${projectId}/deployments/${jobId}`);

export const issueRunnerToken = (projectId, jobId) =>
  fetchApi(`/projects/${projectId}/deployments/${jobId}/runner-token`, {
    method: 'POST',
  });

export const confirmDeploymentJob = (projectId, jobId) =>
  fetchApi(`/projects/${projectId}/deployments/${jobId}/confirm`, {
    method: 'POST',
  });

export const cancelDeploymentJob = (projectId, jobId, reason = '') =>
  fetchApi(`/projects/${projectId}/deployments/${jobId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  });

export function getDeploymentWsUrl(jobId, token = getAuthToken()) {
  const origin = getApiOrigin();
  const wsOrigin = origin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${wsOrigin}/ws/deployments/${encodeURIComponent(jobId)}${qs}`;
}
