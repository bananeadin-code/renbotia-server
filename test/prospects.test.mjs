// Prospección directa: el equipo arma la demo de un negocio, el enlace público
// responde como su bot y registra visitas, mensajes y registros que llegan de ahí.
import http from 'node:http';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

// IA falsa (API de Anthropic local): extrae un perfil o responde como el bot.
const fakeAi = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const sys = JSON.stringify(JSON.parse(body).system);
    const text = sys.includes('Extraes los datos')
      ? JSON.stringify({
          name: body.includes('SIN_NOMBRE') ? '' : 'Clínica Sonrisa',
          sector: 'Consultorio dental',
          summary: 'Clínica dental familiar.',
          hours: 'Lunes a sábado de 9 a 19',
          location: 'Centro',
          basePricing: 'Limpieza desde $600',
          services: ['Limpieza', 'Ortodoncia'],
          faqs: [{ question: '¿Cuánto cuesta una limpieza?', answer: 'Desde $600.' }],
        })
      : 'Hola, la limpieza cuesta desde $600.';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'x',
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 1 },
      })
    );
  });
});
await new Promise((r) => fakeAi.listen(0, r));
process.env.ANTHROPIC_API_KEY = 'test-key';
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fakeAi.address().port}`;

const { setupDb, teardownDb, makeOwner } = await import('./helpers.mjs');

describe('Prospección directa', () => {
  let srv, A, startSession, User, Prospect, funnel, admin, owner;
  before(async () => {
    await setupDb();
    ({ startSession } = await import('../src/services/session.service.js'));
    ({ User } = await import('../src/models/User.js'));
    ({ Prospect } = await import('../src/models/Prospect.js'));
    funnel = await import('../src/services/funnel.service.js');
    const { createApp } = await import('../src/app.js');
    srv = createApp().listen(0);
    A = `http://127.0.0.1:${srv.address().port}/api`;
    const a = await makeOwner('Admin');
    await User.updateOne({ _id: a.user._id }, { $set: { role: 'admin' } });
    admin = (await startSession({ user: await User.findById(a.user._id), silent: true })).accessToken;
    owner = (await startSession({ user: (await makeOwner('Cliente')).user, silent: true })).accessToken;
  });
  after(async () => {
    srv?.close();
    fakeAi.close();
    await teardownDb();
  });

  const call = async (method, path, t, body) => {
    const r = await fetch(`${A}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return [r.status, await r.json().catch(() => null)];
  };

  let p;
  it('solo el equipo puede ver y crear prospectos', async () => {
    assert.equal((await call('GET', '/prospects', null))[0], 401);
    assert.equal((await call('GET', '/prospects', owner))[0], 403);
    const [s, d] = await call('POST', '/prospects', admin, {
      phone: '618 123 4567',
      niche: 'Dentistas',
      responseMinutes: 840,
      description: 'Clínica dental en el centro, limpieza desde 600 pesos, abrimos de lunes a sábado.',
    });
    assert.equal(s, 201, JSON.stringify(d));
    p = d.data.prospect;
    assert.equal(p.name, 'Clínica Sonrisa');
    assert.match(p.demo.slug, /^clinica-sonrisa-[a-z0-9]{6}$/);
    assert.equal(p.demo.faqs.length, 1);
    assert.equal(p.status, 'nuevo');
  });

  it('si el sitio no se puede leer pero hay descripción, arma la demo con la descripción', async () => {
    const [s1, d1] = await call('POST', '/prospects', admin, {
      website: 'http://127.0.0.1/',
      description: 'Clínica dental en el centro, limpieza desde 600 pesos, abrimos de lunes a sábado.',
    });
    assert.equal(s1, 201, JSON.stringify(d1));
    const [s2, d2] = await call('POST', '/prospects', admin, { website: 'http://127.0.0.1/' });
    // Sin descripción, el sitio es lo único: si no se lee, se explica el motivo.
    assert.equal(s2, 422, JSON.stringify(d2));
    assert.equal(d2.details.code, 'BAD_URL');
  });

  it('si el texto no menciona el nombre, usa el que escribió el equipo', async () => {
    const [st, d] = await call('POST', '/prospects', admin, { name: 'Vita Dental & Spa', description: 'SIN_NOMBRE consultorio con limpiezas y brackets en Durango.' });
    assert.equal(st, 201, JSON.stringify(d));
    assert.equal(d.data.prospect.name, 'Vita Dental & Spa');
  });

  it('marcar como enviado pone estado y seguimiento en 3 días', async () => {
    const [s, d] = await call('PATCH', `/prospects/${p.id}`, admin, { markSent: true, demo: { hours: 'L-S 9 a 20' } });
    assert.equal(s, 200);
    assert.equal(d.data.prospect.status, 'enviado');
    assert.ok(d.data.prospect.sentAt);
    const days = (new Date(d.data.prospect.followUpAt) - Date.now()) / 864e5;
    assert.ok(days > 2.9 && days < 3.1);
    assert.equal(d.data.prospect.demo.hours, 'L-S 9 a 20');
  });

  it('la demo pública no expone datos internos y cuenta visitas y mensajes', async () => {
    const slug = p.demo.slug;
    const [s, d] = await call('GET', `/demo/p/${slug}`, null);
    assert.equal(s, 200);
    assert.equal(d.data.demo.name, 'Clínica Sonrisa');
    assert.equal(d.data.demo.phone, undefined);
    assert.equal(d.data.demo.notes, undefined);
    await call('GET', `/demo/p/${slug}?preview=1`, null); // vista previa del panel: no cuenta

    const [ms, md] = await call('POST', `/demo/p/${slug}/message`, null, { message: '¿Cuánto cuesta una limpieza?' });
    assert.equal(ms, 200);
    assert.match(md.data.reply, /600/);
    await call('POST', `/demo/p/${slug}/cta`, null);

    const doc = await Prospect.findById(p.id).lean();
    assert.equal(doc.demo.views, 1);
    assert.ok(doc.demo.firstViewedAt);
    assert.equal(doc.demo.messages, 1);
    assert.equal(doc.demo.signups, 1);
    assert.equal((await call('GET', '/demo/p/no-existe-zzzzzz', null))[0], 404);
  });

  it('el registro que llega desde la demo se liga al prospecto y al canal', async () => {
    const [s] = await call('POST', '/auth/register', null, {
      name: 'Dra Sonrisa',
      email: 'dra.sonrisa@test.dev',
      password: 'PruebaLocal123!',
      acq: { source: 'prospeccion', medium: 'demo', campaign: p.demo.slug },
    });
    assert.ok(s === 200 || s === 201, `registro ${s}`);
    const u = await User.findOne({ email: 'dra.sonrisa@test.dev' }).lean();
    assert.equal(funnel.channelOf(u), 'prospeccion');
    const [, d] = await call('GET', '/prospects', admin);
    const row = d.data.prospects.find((x) => x.id === p.id);
    assert.equal(row.signups.length, 1);
    assert.equal(d.data.stats.viewed, 1);
    assert.equal(d.data.stats.signups, 1);
  });

  it('marcado como perdido, la demo deja de responder', async () => {
    await call('PATCH', `/prospects/${p.id}`, admin, { status: 'perdido' });
    assert.equal((await call('GET', `/demo/p/${p.demo.slug}`, null))[0], 404);
    assert.equal((await call('POST', `/demo/p/${p.demo.slug}/message`, null, { message: 'hola' }))[0], 404);
  });
});
