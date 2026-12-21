// Avisos al dueño por WhatsApp (Pro/Elite): vinculación con código mandado al
// número de RenBotIA, envío con plantilla, solo planes de pago y tope diario.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.OWNER_ALERTS_PHONE_NUMBER_ID = 'PN-RENBOTIA';
process.env.OWNER_ALERTS_DAILY_MAX = '2';
process.env.WHATSAPP_TOKEN ||= 'token-de-prueba';
const { setupDb, teardownDb, makeOwner } = await import('./helpers.mjs');

describe('Avisos al dueño por WhatsApp', () => {
  let srv, A, startSession, Session, Business, Subscription, Plan, alerts, sent, texts, o, token;
  before(async () => {
    await setupDb();
    ({ startSession } = await import('../src/services/session.service.js'));
    ({ Session } = await import('../src/models/Session.js'));
    ({ Business } = await import('../src/models/Business.js'));
    ({ Subscription } = await import('../src/models/Subscription.js'));
    ({ Plan } = await import('../src/models/Plan.js'));
    alerts = await import('../src/services/ownerAlerts.service.js');
    sent = [];
    texts = [];
    alerts.__setAlertDeps({
      sendTemplate: async (m) => (sent.push(m), { ok: true }),
      sendText: async (m) => (texts.push(m), { ok: true }),
    });
    const { createApp } = await import('../src/app.js');
    srv = createApp().listen(0);
    A = `http://127.0.0.1:${srv.address().port}/api`;
    o = await makeOwner('Alerta');
    token = (await startSession({ user: o.user, silent: true })).accessToken;
    await Session.updateMany({ user: o.user._id }, { $set: { stepUpAt: new Date() } });
  });
  after(async () => {
    srv?.close();
    await teardownDb();
  });

  const call = async (method, path, body) => {
    const r = await fetch(`${A}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return [r.status, await r.json().catch(() => null)];
  };
  const setPlan = async (key) => {
    const plan = await Plan.findOne({ key });
    await Subscription.updateOne({ business: o.business._id }, { $set: { plan: plan._id } });
  };

  it('en Free no se puede activar', async () => {
    const [, d] = await call('GET', '/owner-alerts');
    assert.equal(d.data.available, false);
    const [s, e] = await call('POST', '/owner-alerts/code');
    assert.equal(s, 403);
    assert.equal(e.details.code, 'PLAN_REQUIRED');
  });

  let code;
  it('en Pro genera un código y se vincula al mandarlo al número de RenBotIA', async () => {
    await setPlan('pro');
    const [s, d] = await call('POST', '/owner-alerts/code');
    assert.equal(s, 200);
    code = d.data.code;
    assert.match(code, /^AV-[A-Z0-9]{8}$/);

    assert.equal(await alerts.tryLinkAlerts({ waId: '5216181112222', text: 'AV-ZZZZZZZZ', phoneNumberId: 'PN-RENBOTIA' }), false);
    assert.equal(await alerts.tryLinkAlerts({ waId: '5216181112222', text: ` ${code.toLowerCase()} `, phoneNumberId: 'PN-RENBOTIA' }), true);
    assert.match(texts.at(-1).text, /Listo/);
    const [, v] = await call('GET', '/owner-alerts');
    assert.equal(v.data.linked, true);
    assert.equal(v.data.enabled, true);
    assert.equal(v.data.number, '+52 •••• 2222');
    // un solo uso
    assert.equal(await alerts.tryLinkAlerts({ waId: '5219999999999', text: code, phoneNumberId: 'PN-RENBOTIA' }), false);
  });

  it('manda la plantilla con variables limpias desde el número de RenBotIA', async () => {
    sent.length = 0;
    const ok = await alerts.notifyOwnerWhatsApp(o.business._id, 'lead', { contactName: 'Ana\nLópez', reason: 'quiere   agendar\tuna limpieza' });
    assert.equal(ok, true);
    const m = sent[0];
    assert.equal(m.phoneNumberId, 'PN-RENBOTIA');
    assert.equal(m.to, '5216181112222');
    assert.equal(m.templateName, 'aviso_cliente_listo');
    assert.deepEqual(m.bodyParams, ['Alerta', 'Negocio Alerta', 'Ana López, quiere agendar una limpieza']);
    assert.equal(await alerts.notifyOwnerWhatsApp(o.business._id, 'attention', {}), true);
    assert.deepEqual(sent[1].bodyParams.slice(2), ['no lo especificó']);
  });

  it('respeta el tope diario, el apagado y el plan', async () => {
    sent.length = 0;
    assert.equal(await alerts.notifyOwnerWhatsApp(o.business._id, 'waiting', { count: 3 }), false); // tope 2 ya usado
    await Business.updateOne({ _id: o.business._id }, { $set: { 'whatsappAlerts.day': '2000-01-01' } });
    assert.equal(await alerts.notifyOwnerWhatsApp(o.business._id, 'waiting', { count: 3 }), true);
    assert.deepEqual(sent[0].bodyParams.slice(2), ['3']);

    await call('PATCH', '/owner-alerts', { enabled: false });
    assert.equal(await alerts.notifyOwnerWhatsApp(o.business._id, 'lead', {}), false);
    await call('PATCH', '/owner-alerts', { enabled: true });
    await setPlan('free');
    assert.equal(await alerts.notifyOwnerWhatsApp(o.business._id, 'lead', {}), false);
    await setPlan('elite');
    await call('DELETE', '/owner-alerts');
    const [, v] = await call('GET', '/owner-alerts');
    assert.equal(v.data.linked, false);
    assert.equal(await alerts.notifyOwnerWhatsApp(o.business._id, 'lead', {}), false);
  });
});
