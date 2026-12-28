import test from 'node:test';
import assert from 'node:assert/strict';
import { github } from '../lib/sync.js';

// GitHub as a fine-grained token without this repository sees it: the public repository reads (and reports the
// owner's own push permission), but a save is "not found".
const fake = ({ putStatus = 404, branches = ['main'] } = {}) => async (url, init = {}) => {
  const res = (status, body) => ({ status, ok: status < 300, json: async () => body });
  if (init.method === 'PUT') return putStatus === 200 ? res(200, { content: { sha: 'new' } }) : res(putStatus, { message: 'Not Found' });
  if (/\/branches\/([^/?]+)$/.test(url)) return branches.includes(decodeURIComponent(/\/branches\/([^/?]+)$/.exec(url)[1])) ? res(200, {}) : res(404, {});
  if (/\/contents\//.test(url)) return res(200, []);
  return res(200, { private: false, default_branch: 'main', permissions: { push: true } });
};
const cfg = { owner: 'o', repo: 'r', branch: '', token: 'github_pat_TEST0123456789' };

test('a save GitHub answers "not found" says what to fix, not a crash', async () => {
  await assert.rejects(github(cfg, fake()).write('sheet-data/x.json', '{}', null, 'm'), /hasn’t been given this repository.*Only select repositories → add r/);
  await assert.rejects(github({ ...cfg, branch: 'play' }, fake()).write('a', '{}', null, 'm'), /branch “play”/);
});

test('Check proves a save works, not the account permission', async () => {
  assert.equal((await github(cfg, fake()).check('sheet-data')).canWrite, false);
  assert.equal((await github(cfg, fake({ putStatus: 403 })).check('sheet-data')).canWrite, false);
  assert.equal((await github(cfg, fake({ putStatus: 200 })).check('sheet-data')).canWrite, true);
  await assert.rejects(github({ ...cfg, branch: 'nope' }, fake({ putStatus: 200 })).check('sheet-data'), /no branch “nope”.*Leave Branch blank to use main/);
});
