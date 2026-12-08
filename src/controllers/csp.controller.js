import { CspReport } from '../models/CspReport.js';
import { logger } from '../utils/logger.js';

// Ruido conocido: extensiones del navegador y esquemas internos, no son del sitio.
const NOISE = /^(chrome|moz|safari|safari-web|ms-browser)-extension:|^about:|^(webkit-masked-url|blob):/i;

/** Origen de una URL (sin ruta ni query) o el valor especial tal cual (inline, eval). */
function originOf(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  try {
    return new URL(v).origin;
  } catch {
    return v.slice(0, 60);
  }
}

/** Ruta de la página, sin query (puede traer datos personales en parámetros). */
function pathOf(value) {
  try {
    return new URL(String(value)).pathname.slice(0, 120);
  } catch {
    return '';
  }
}

/**
 * POST /api/csp-report — reportes del navegador por la CSP "solo reporte".
 * Acepta el formato clásico (report-uri: { "csp-report": {...} }) y el de la
 * Reporting API (lista de { type: "csp-violation", body }). Siempre responde
 * 204 (después de guardar): el navegador no espera nada ni recibe información.
 */
export async function receiveCspReport(req, res) {
  try {
    const raw = req.body;
    const items = Array.isArray(raw)
      ? raw.filter((r) => r?.type === 'csp-violation').map((r) => r.body || {})
      : raw?.['csp-report']
        ? [raw['csp-report']]
        : [];
    for (const r of items.slice(0, 20)) {
      const blockedRaw = r['blocked-uri'] ?? r.blockedURL ?? '';
      const sourceRaw = r['source-file'] ?? r.sourceFile ?? '';
      if (NOISE.test(blockedRaw) || NOISE.test(sourceRaw)) continue;
      const directive = String(r['effective-directive'] ?? r.effectiveDirective ?? r['violated-directive'] ?? '').slice(0, 40);
      const blocked = originOf(blockedRaw) || 'inline';
      const sourceFile = originOf(sourceRaw);
      const key = `${directive}|${blocked}|${sourceFile}`.slice(0, 300);
      const sample = String(r['script-sample'] ?? r.sample ?? '').slice(0, 120);
      const update = {
        $inc: { count: 1 },
        $set: { lastSeenAt: new Date(), page: pathOf(r['document-uri'] ?? r.documentURL), ...(sample ? { sample } : {}) },
        $setOnInsert: { directive, blocked, sourceFile, firstSeenAt: new Date() },
      };
      try {
        await CspReport.updateOne({ key }, update, { upsert: true });
      } catch (err) {
        // Dos reportes iguales al mismo tiempo: el segundo choca al crear; ya existe, se suma.
        if (err?.code !== 11000) throw err;
        await CspReport.updateOne({ key }, update);
      }
    }
  } catch (err) {
    logger.warn(`CSP report: ${err.message}`);
  }
  res.status(204).end();
}
