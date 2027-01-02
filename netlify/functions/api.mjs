import { getStore } from '@netlify/blobs';
import { handle } from './lib/game.mjs';
import { storeName } from './lib/store-name.mjs';

export default async (req, context) => {
  const url = new URL(req.url);
  let body = null;
  if (req.method === 'POST') {
    try {
      body = await req.json();
    } catch {
      return json(400, { error: 'בקשה לא תקינה.' });
    }
  }
  const store = getStore({ name: storeName(context.deploy?.context), consistency: 'strong' });
  const { status, data, redirect, pdf } = await handle(
    {
      method: req.method,
      path: url.pathname,
      body,
      query: Object.fromEntries(url.searchParams),
      origin: url.origin,
      adminCode: req.headers.get('x-admin-code'),
      adminSecret: process.env.ADMIN_CODE,
    },
    store,
  );
  if (redirect) return Response.redirect(redirect, status);
  if (pdf) {
    return new Response(pdf, {
      status,
      headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store' },
    });
  }
  return json(status, data);
};

const json = (status, data) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export const config = { path: '/api/*' };
