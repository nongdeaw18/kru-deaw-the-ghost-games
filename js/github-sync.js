const GH_TOKEN_KEY = 'kru_deaw_gh_token_v1';
const GH_OWNER = 'nongdeaw18';
const GH_REPO = 'kru-deaw-the-ghost-games';
const GH_BRANCH = 'main';

export function saveGitHubToken(token) {
  const clean = (token || '').trim();
  if (!clean) {
    localStorage.removeItem(GH_TOKEN_KEY);
    return;
  }
  localStorage.setItem(GH_TOKEN_KEY, clean);
}

export function loadGitHubToken() {
  return localStorage.getItem(GH_TOKEN_KEY) || '';
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  return arrayBufferToBase64(bytes.buffer);
}

function base64ToUtf8(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function ghFetch(path, token, options = {}) {
  const url = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.message || `GitHub API Error (${res.status})`);
  }
  return res.json();
}

async function getExistingSha(path, token) {
  try {
    const data = await ghFetch(`${path}?ref=${GH_BRANCH}`, token, { method: 'GET' });
    return { sha: data.sha, content: data.content };
  } catch {
    return { sha: null, content: null };
  }
}

export async function uploadBlobToGitHub(repoPath, blob, commitMessage) {
  const token = loadGitHubToken();
  if (!token) return false;

  const buf = await blob.arrayBuffer();
  const base64Content = arrayBufferToBase64(buf);
  const { sha } = await getExistingSha(repoPath, token);

  const body = {
    message: commitMessage,
    content: base64Content,
    branch: GH_BRANCH,
  };
  if (sha) body.sha = sha;

  await ghFetch(repoPath, token, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  return true;
}

export async function updateManifestOnGitHub(mutatorFn, commitMessage = 'Update assets/manifest.json') {
  const token = loadGitHubToken();
  if (!token) return false;

  const { sha, content } = await getExistingSha('assets/manifest.json', token);
  let manifest = { audio: {}, shadows: [], eyes: [], ghosts: {} };
  if (content) {
    try {
      manifest = JSON.parse(base64ToUtf8(content));
    } catch {
      // Keep fallback structure
    }
  }

  mutatorFn(manifest);

  const body = {
    message: commitMessage,
    content: utf8ToBase64(JSON.stringify(manifest, null, 2) + '\n'),
    branch: GH_BRANCH,
  };
  if (sha) body.sha = sha;

  await ghFetch('assets/manifest.json', token, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  return true;
}
