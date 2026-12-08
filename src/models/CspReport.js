import mongoose from 'mongoose';

/**
 * Lo que la CSP estricta (modo "solo reporte", sin 'unsafe-inline') habría
 * bloqueado en renbotia.com. Agrupado por tipo + origen para no guardar un
 * documento por visita. Sirve para decidir si ya se puede aplicar en serio.
 * Se borra solo a los 30 días sin volver a verse.
 */
const cspReportSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // directiva|bloqueado|archivo
    directive: { type: String, default: '' }, // script-src-elem, script-src-attr…
    blocked: { type: String, default: '' }, // 'inline', 'eval' u origen (https://x.com)
    sourceFile: { type: String, default: '' }, // origen del script que lo provocó
    sample: { type: String, default: '' }, // primeros caracteres del código bloqueado
    page: { type: String, default: '' }, // última página donde pasó (ruta, sin query)
    count: { type: Number, default: 0 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

cspReportSchema.index({ lastSeenAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const CspReport = mongoose.model('CspReport', cspReportSchema);
