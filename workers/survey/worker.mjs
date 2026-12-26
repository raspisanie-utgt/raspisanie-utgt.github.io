// Only POST /vote from the timetable page, validated against the published ordinary timetable.
import survey from '../../site/room-survey.js';

const SITE = 'https://raspisanie-utgt.github.io';
const MAX_BYTES = 1600;

const headers = {
  'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Methods': 'POST, HEAD',
  'Access-Control-Allow-Headers': 'Content-Type', 'Cache-Control': 'no-store', 'Vary': 'Origin'
};
const result = status => Response.json({ ok: status === 200 }, { status, headers });

async function readBody(request) {
  if (!request.body || Number(request.headers.get('Content-Length')) > MAX_BYTES) return null;
  const buffer = new Uint8Array(MAX_BYTES);
  const reader = request.body.getReader();
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > MAX_BYTES) { await reader.cancel(); return null; }
    buffer.set(value, length);
    length += value.length;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)));
}

async function source(file) {
  const r = await fetch(SITE + '/data/groups/' + file, {
    redirect: 'manual', signal: AbortSignal.timeout(3000)
  });
  if (!r.ok) throw Error();
  return r.json();
}

export async function collect(data, now = Date.now(), load = source) {
  const { group, votes } = data || {};
  if (typeof group !== 'string' || !/^\d\d-[А-ЯЁ]$/.test(group) ||
      !Array.isArray(votes) || votes.length < 1 || votes.length > 3 ||
      votes.some(v => !v || typeof v.value !== 'string' || !v.value.trim() || v.value.length > 100 ||
        typeof v.key !== 'string' || typeof v.id !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v.id)) ||
      new Set(votes.map(v => v.key)).size !== votes.length) return { status: 400 };

  // The client cannot choose a URL, a subject label or a correction. Only base timetables are read.
  const index = await load('index.json');
  const info = index.groups.find(g => g.group === group && g.verified);
  if (!info || !/^[a-z0-9_-]+\.json$/.test(info.file)) return { status: 409 };
  const day = new Date(now + 3 * 3600000).toISOString().slice(0, 10);
  const list = survey.questions(await load(info.file), group, day, {
    validFrom: index.valid_from, validTo: index.valid_to
  }, key => !votes.some(v => v.key === key));
  const rows = [];
  for (const vote of votes) {
    const q = list.find(q => q.key === vote.key);
    if (!q) return { status: 409 };
    const { valid, value } = survey.answerFor(q, vote.value);
    if (!valid || !value) return { status: 400 };
    const field = { teacher: 'Преподаватель', subject: 'Предмет', room: 'Кабинет' }[q.kind];
    rows.push({ question: group + '/' + q.key, label: group + ' · ' + survey.slot(q) + '\n' + field,
      value, id: vote.id });
  }
  return { status: 200, rows };
}

// No public reader, student accounts, database or credentials on the page.
// One temporary private GitHub issue. Close the issue to stop accepting replies.
const pending = new Map();

async function post(rows, target, token, call) {
  const match = /^raspisanie-utgt\/([a-z0-9._-]+)#([1-9]\d*)$/i.exec(target || '');
  if (!match || !token) return 503;
  const repo = 'raspisanie-utgt/' + match[1];
  const base = 'https://api.github.com/repos/' + repo;
  const issue = '/issues/' + match[2];
  async function github(path, body) {
    const res = await call(base + path, {
      method: body ? 'POST' : 'GET', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(3500),
      headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'utgt-survey',
        Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: body && JSON.stringify({ body })
    });
    if (res.status !== (body ? 201 : 200)) throw Error();
    return res.json();
  }
  const [meta, inbox] = await Promise.all([github(''), github(issue)]);
  if (meta.private !== true || meta.visibility !== 'private' || meta.archived || meta.full_name !== repo ||
      inbox.repository_url !== base || inbox.number !== Number(match[2]) || inbox.pull_request ||
      inbox.state !== 'open' || inbox.locked || !inbox.body?.includes('<!-- utgt-private-suggestions-v1 -->')) return 410;
  if (!rows.length) return 204; // HEAD checks readiness without adding a test reply.

  const ids = rows.map(r => r.question + ':' + r.id).sort().join('|');
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ids));
  const marker = '<!-- utgt-vote:' + Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('') + ' -->';
  // If the previous response was lost, retry the same ballot without an extra comment.
  if (!Number.isSafeInteger(inbox.comments) || inbox.comments < 0) throw Error();
  const last = Math.ceil(inbox.comments / 100);
  for (let page = last; page > 0 && page >= last - 1; page--) {
    const comments = await github(issue + '/comments?per_page=100&page=' + page);
    if (!Array.isArray(comments)) throw Error();
    if (comments.some(c => c.body?.includes(marker))) return 200;
  }
  const text = rows.map(row => (row.label + ' — ' + row.value).split('\n')
    .map(line => '    ' + line.replace(/[\r\t]/g, ' ')).join('\n')).join('\n\n');
  const result = await github(issue + '/comments', text + '\n\n' + marker);
  return result.id ? 200 : 503;
}

export async function publish(rows, env, call = fetch) {
  const key = rows.map(r => r.question + ':' + r.id).sort().join('|');
  if (pending.has(key)) return pending.get(key);
  const job = post(rows, env.SURVEY_TARGET, env.SURVEY_ISSUES_TOKEN, call);
  pending.set(key, job);
  try { return await job; } finally { pending.delete(key); }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/vote') return result(404);
    if (request.headers.get('Origin') !== SITE) return result(403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const probe = request.method === 'HEAD';
    if (!probe && request.method !== 'POST') return result(405);
    if (!probe && !/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return result(415);
    try {
      const rate = await env.SUBMISSIONS.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
      if (!rate.success) return result(429);
      if (probe) return new Response(null, { status: await publish([], env), headers });
      const input = await readBody(request).catch(() => null);
      const { status, rows } = await collect(input);
      return result(status === 200 ? await publish(rows, env) : status);
    } catch { return result(503); }
  }
};
