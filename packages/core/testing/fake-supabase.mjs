// A local fake of the Supabase endpoints COLOSSEUM uses (password auth and the `chats` table with its
// one-account-only rule), for end-to-end tests of the desktop and terminal apps. Not for production.
import { createServer } from 'node:http';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

export async function startFakeSupabase() {
  const users = new Map(); // email -> { password, name }
  const chats = new Map(); // `${owner}/${id}` -> row with owner
  const session = (email) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const user = { id: `id-${email}`, aud: 'authenticated', role: 'authenticated', email, user_metadata: { name: users.get(email).name }, app_metadata: {}, created_at: new Date().toISOString() };
    return { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: user.id, email, exp })}.sig`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: `r-${email}`, user };
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const send = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(json === undefined ? '' : JSON.stringify(json));
    };
    const fail = (code, msg) => send(400, { code: 400, error_code: code, msg });
    let owner;
    try {
      owner = JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')).email;
    } catch {}

    if (url.pathname === '/auth/v1/signup') {
      if (users.has(body.email)) return fail('user_already_exists', 'User already registered');
      users.set(body.email, { password: body.password, name: body.data?.name });
      return send(200, session(body.email));
    }
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const email = String(body.refresh_token).replace(/^r-/, '');
        return users.has(email) ? send(200, session(email)) : fail('refresh_token_not_found', 'Invalid Refresh Token');
      }
      const u = users.get(body.email);
      if (!u || u.password !== body.password) return fail('invalid_credentials', 'Invalid login credentials');
      return send(200, session(body.email));
    }
    if (url.pathname === '/auth/v1/logout') return send(204);
    if (url.pathname === '/auth/v1/user' && owner) return send(200, session(owner).user);

    if (url.pathname === '/rest/v1/chats') {
      if (!owner) return send(401, { message: 'not logged in' });
      const id = url.searchParams.get('id')?.replace(/^eq\./, '');
      const mine = [...chats.values()].filter((c) => c.owner === owner).map(({ owner: _, ...row }) => row);
      if (req.method === 'GET') {
        if (!id) return send(200, mine.map(({ id, title, updated_at }) => ({ id, title, updated_at })));
        const row = mine.find((c) => c.id === id);
        return row ? send(200, row) : send(406, { code: 'PGRST116', message: 'no rows' });
      }
      if (req.method === 'POST') {
        for (const row of [].concat(body)) chats.set(`${owner}/${row.id}`, { ...row, owner });
        return send(201);
      }
      if (req.method === 'DELETE') return chats.delete(`${owner}/${id}`), send(204);
    }
    send(404, { message: `fake Supabase has no ${req.method} ${url.pathname}` });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, users, chats, close: () => server.close() };
}
