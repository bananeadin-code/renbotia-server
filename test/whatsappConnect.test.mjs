// Conectar WhatsApp: la confirmación de identidad se pide ANTES de abrir Meta
// (/whatsapp/start) y su permiso cubre el canje del código, que caduca en segundos.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.WHATSAPP_EMBEDDED_ENABLED = 'true';
const { setupDb, teardownDb, makeOwner } = await import('./helpers.mjs');

describe('Conectar WhatsApp con permiso previo', () => {
  let srv, A, Session, startSession, o, token, other;
  before(async () => {
    await setupDb();
    ({ startSession } = await import('../src/services/session.service.js'));
    ({ Session } = await import('../src/models/Session.js'));
    const { createApp } = await import('../src/app.js');
    srv = createApp().listen(0);
    A = `http://127.0.0.1:${srv.address().port}/api`;
    o = await makeOwner('Wa');
    token = (await startSession({ user: o.user, silent: true })).accessToken;
    other = (await startSession({ user: o.user, silent: true })).accessToken; // otra sesión del mismo dueño
  });
  after(async () => {
    srv?.close();
    await teardownDb();
  });

  const call = async (path, t, body) => {
    const r = await fetch(`${A}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify(body || {}),
    });
    return [r.status, await r.json().catch(() => null)];
  };
  const code = 'codigo-de-meta-de-prueba';

  it('sin confirmación reciente, empezar y conectar piden confirmar identidad', async () => {
    const [s1, d1] = await call('/connections/whatsapp/start', token);
    assert.equal(s1, 403);
    assert.equal(d1.details.code, 'STEP_UP_REQUIRED');
    const [s2, d2] = await call('/connections/whatsapp', token, { code });
    assert.equal(s2, 403);
    assert.equal(d2.details.code, 'STEP_UP_REQUIRED');
  });

  let ticket;
  it('con confirmación, /start entrega un permiso', async () => {
    await Session.updateMany({ user: o.user._id }, { $set: { stepUpAt: new Date() } });
    const [s, d] = await call('/connections/whatsapp/start', token);
    assert.equal(s, 200);
    ticket = d.data.ticket;
    assert.ok(ticket);
  });

  it('el permiso deja pasar al canje aunque la confirmación ya venció', async () => {
    await Session.updateMany({ user: o.user._id }, { $set: { stepUpAt: new Date(Date.now() - 3600e3) } });
    // Pasa la verificación y llega a Meta (aquí sin red: el canje falla con 502, no con 403).
    const [s, d] = await call('/connections/whatsapp', token, { code, ticket });
    assert.equal(s, 502, JSON.stringify(d));
    assert.equal(d.details.code, 'EXCHANGE_FAILED');
  });

  it('el permiso no sirve en otra sesión ni alterado', async () => {
    const [s1, d1] = await call('/connections/whatsapp', other, { code, ticket });
    assert.equal(s1, 403);
    assert.equal(d1.details.code, 'STEP_UP_REQUIRED');
    const forged = `${ticket.split('.')[0]}.AAAA`;
    const [s2] = await call('/connections/whatsapp', token, { code, ticket: forged });
    assert.equal(s2, 403);
  });
});
