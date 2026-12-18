// Minimal GitHub REST "contents" client for committing the encrypted edits file.
// The token is the user's own fine-grained token (this repo only, Contents: read and write).
// It lives only in this browser's localStorage and is sent only to the GitHub API.
'use strict';

const GitHub = (() => {
  const API = 'https://api.github.com';

  // A different API base is allowed only when the page itself runs on localhost (for tests),
  // so a crafted link can never send the token anywhere else.
  function apiBase() {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const override = new URLSearchParams(location.search).get('api');
    if (local && override && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(override)) return override;
    return API;
  }

  function utf8ToB64(str) { return SiteCrypto.b64(new TextEncoder().encode(str)); }
  function b64ToUtf8(b) { return new TextDecoder().decode(SiteCrypto.unb64(b.replace(/\s/g, ''))); }

  function headers(token) {
    return {
      'Accept': 'application/vnd.github+json',
      'Authorization': 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  function url(cfg, path) {
    const p = path.split('/').map(encodeURIComponent).join('/');
    return `${apiBase()}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${p}`;
  }

  async function fail(res, what) {
    let detail = '';
    try { detail = (await res.json()).message || ''; } catch (_) { /* ignore */ }
    const hints = {
      401: 'The token was refused. Check it has not expired.',
      403: 'The token lacks permission. It needs Contents: Read and write on this repo.',
      404: 'Repo or file not found. Check owner and repo name in Settings, and that the token can see this repo.',
      409: 'Someone else changed the file at the same moment. Try again.',
      422: 'GitHub rejected the change.',
    };
    const e = new Error(`${what}: ${hints[res.status] || 'HTTP ' + res.status}${detail ? ' (' + detail + ')' : ''}`);
    e.status = res.status;
    throw e;
  }

  // Returns { text, sha } or null when the file does not exist yet.
  async function getFile(cfg, path) {
    const res = await fetch(`${url(cfg, path)}?ref=${encodeURIComponent(cfg.branch)}`,
      { headers: headers(cfg.token), cache: 'no-store' });
    if (res.status === 404) {
      // 404 is also what GitHub returns for a repo the token cannot see; check the repo itself.
      const r = await fetch(`${apiBase()}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`,
        { headers: headers(cfg.token), cache: 'no-store' });
      if (!r.ok) await fail(r, 'Reading repo');
      return null;
    }
    if (!res.ok) await fail(res, 'Reading ' + path);
    const j = await res.json();
    return { text: b64ToUtf8(j.content || ''), sha: j.sha };
  }

  async function putFile(cfg, path, text, sha, message) {
    const body = { message, content: utf8ToB64(text), branch: cfg.branch };
    if (sha) body.sha = sha;
    const res = await fetch(url(cfg, path), {
      method: 'PUT', headers: { ...headers(cfg.token), 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!res.ok) await fail(res, 'Saving ' + path);
    return res.json();
  }

  return { getFile, putFile, apiBase };
})();
