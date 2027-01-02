/* An in-memory GitHub repository answering the few REST calls the sync uses. fetch(url, init) like the browser's. */
export function fakeGitHub({ isPrivate = true, token = 'tok', tokens = [token] } = {}) {
  const files = new Map();       // path -> { sha, b64 }
  const commits = [];            // { sha, path, b64, date, message }
  let n = 0;
  const sha = () => 'sha' + (++n).toString(16).padStart(6, '0');
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (!tokens.some((t) => (init.headers?.Authorization || '') === `Bearer ${t}`)) return json(401, { message: 'Bad credentials' });
    const m = /^\/repos\/[^/]+\/[^/]+(\/.*)?$/.exec(u.pathname);
    if (!m) return json(404, {});
    const rest = m[1] || '';
    if (!rest) return json(200, { private: isPrivate, default_branch: 'main', permissions: { push: true } });
    if (rest.startsWith('/git/blobs/')) { const s = rest.slice(11); const f = [...files.values(), ...commits].find((x) => x.sha === s); return f ? json(200, { content: f.b64, encoding: 'base64' }) : json(404, {}); }
    if (rest === '/commits') { const p = u.searchParams.get('path'); return json(200, commits.filter((c) => c.path === p).reverse().map((c) => ({ sha: 'c' + c.sha, commit: { message: c.message, committer: { date: c.date } } }))); }
    if (!rest.startsWith('/contents/')) return json(404, {});
    const path = decodeURIComponent(rest.slice(10));
    if (init.method === 'DELETE') {
      const body = JSON.parse(init.body), cur = files.get(path);
      if (!cur) return json(404, {});
      if (body.sha !== cur.sha) return json(409, { message: 'does not match' });
      files.delete(path); commits.push({ sha: sha(), path, b64: '', date: new Date().toISOString(), message: body.message });
      return json(200, { commit: {} });
    }
    if ((init.method || 'GET') === 'PUT') {
      const body = JSON.parse(init.body), cur = files.get(path);
      if (cur && body.sha !== cur.sha) return json(409, { message: 'does not match' });
      if (!cur && body.sha) return json(422, { message: 'sha wasn’t supplied' });
      const f = { sha: sha(), b64: body.content };
      files.set(path, f);
      commits.push({ sha: f.sha, path, b64: f.b64, date: new Date().toISOString(), message: body.message });
      return json(201, { content: { sha: f.sha, path } });
    }
    const ref = u.searchParams.get('ref');
    if (ref && ref.startsWith('c')) { const c = commits.find((x) => 'c' + x.sha === ref && x.path === path); return c ? json(200, { sha: c.sha, content: c.b64, encoding: 'base64' }) : json(404, {}); }
    const f = files.get(path);
    if (f) return json(200, f.b64.length > 1400000 ? { sha: f.sha, content: '', encoding: 'none' } : { sha: f.sha, content: f.b64, encoding: 'base64' });
    const kids = [...files.entries()].filter(([p]) => p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/'));
    return kids.length ? json(200, kids.map(([p, x]) => ({ type: 'file', name: p.split('/').pop(), path: p, sha: x.sha }))) : json(404, {});
  };
  return { fetch, files, commits, text: (p) => files.has(p) ? Buffer.from(files.get(p).b64, 'base64').toString('utf8') : null };
}
