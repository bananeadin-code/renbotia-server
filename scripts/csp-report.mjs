/**
 * Resumen de lo que la CSP estricta (modo "solo reporte") habría bloqueado.
 * Si después de 2-4 semanas solo aparece lo que ya está permitido o ruido, se
 * puede quitar 'unsafe-inline' de script-src (infra/frontend/headers.tf).
 *
 * Uso (en el Shell de Render, donde ya está MONGODB_URI):
 *   node scripts/csp-report.mjs
 */
import mongoose from 'mongoose';
import { CspReport } from '../src/models/CspReport.js';

if (!process.env.MONGODB_URI) {
  console.error('\nFalta MONGODB_URI en el entorno.\n');
  process.exit(1);
}
await mongoose.connect(process.env.MONGODB_URI);
const rows = await CspReport.find().sort({ count: -1 }).limit(50).lean();
await mongoose.disconnect();

if (!rows.length) {
  console.log('\nSin reportes en los últimos 30 días: la CSP estricta no habría bloqueado nada.\n');
  process.exit(0);
}
console.log(`\n${rows.length} tipo(s) de bloqueo en los últimos 30 días (más frecuentes primero):\n`);
for (const r of rows) {
  console.log(`• ${r.count}× ${r.directive} → ${r.blocked}${r.sourceFile ? ` (desde ${r.sourceFile})` : ''}`);
  console.log(`  última vez: ${r.lastSeenAt.toISOString().slice(0, 16).replace('T', ' ')} en ${r.page || '?'}`);
  if (r.sample) console.log(`  código: ${r.sample}`);
}
console.log('');
