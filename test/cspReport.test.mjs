// Reportes de la CSP en modo "solo reporte": se agrupan por tipo y origen,
// se ignoran las extensiones del navegador y no se guarda el query de la página.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { setupDb, teardownDb } = await import('./helpers.mjs');

describe('Reportes de CSP', () => {
  let srv, A, CspReport;

  before(async () => {
    await setupDb();
    const { createApp } = await import('../src/app.js');
    srv = createApp().listen(0);
    A = `http://127.0.0.1:${srv.address().port}/api`;
    ({ CspReport } = await import('../src/models/CspReport.js'));
  });
  after(async () => {
    srv.close();
    await teardownDb();
  });

  const send = (body, type = 'application/csp-report') =>
    fetch(`${A}/csp-report`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });

  const inline = {
    'csp-report': {
      'document-uri': 'https://renbotia.com/precios?email=alguien@correo.com',
      'effective-directive': 'script-src-elem',
      'blocked-uri': 'inline',
      'source-file': 'https://www.googletagmanager.com/gtm.js?id=GTM-X',
      'script-sample': 'fbq("init", "123")',
    },
  };

  it('agrupa los repetidos, responde 204 y no guarda el query de la página', async () => {
    assert.equal((await send(inline)).status, 204);
    assert.equal((await send(inline)).status, 204);
    const rows = await CspReport.find().lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].count, 2);
    assert.equal(rows[0].blocked, 'inline');
    assert.equal(rows[0].sourceFile, 'https://www.googletagmanager.com');
    assert.equal(rows[0].page, '/precios', 'sin parámetros (pueden traer datos personales)');
    assert.equal(rows[0].sample, 'fbq("init", "123")');
  });

  it('ignora extensiones del navegador y acepta el formato de la Reporting API', async () => {
    await send({ 'csp-report': { 'effective-directive': 'script-src-elem', 'blocked-uri': 'chrome-extension://abc/x.js' } });
    await send(
      [{ type: 'csp-violation', body: { effectiveDirective: 'script-src-elem', blockedURL: 'https://malo.example/x.js', documentURL: 'https://renbotia.com/' } }],
      'application/reports+json'
    );
    const keys = (await CspReport.find().lean()).map((r) => r.blocked).sort();
    assert.deepEqual(keys, ['https://malo.example', 'inline']);
  });

  it('cuerpo inválido o enorme: igual responde sin romper nada', async () => {
    const r = await fetch(`${A}/csp-report`, { method: 'POST', headers: { 'Content-Type': 'application/csp-report' }, body: '{no es json' });
    assert.ok([204, 400].includes(r.status));
    const big = await send({ 'csp-report': { 'script-sample': 'x'.repeat(40000) } });
    assert.ok([204, 413].includes(big.status));
  });
});
