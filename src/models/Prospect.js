import mongoose from 'mongoose';

/**
 * Prospección directa (equipo de RenBotIA): negocios a los que se les arma un bot
 * de demostración con SU información y se les manda el enlace por WhatsApp o
 * Instagram. Guarda el seguimiento y si el prospecto abrió la demo y le escribió.
 */
export const PROSPECT_STATUSES = ['nuevo', 'enviado', 'respondio', 'llamada', 'ganado', 'perdido'];

const faqSchema = new mongoose.Schema(
  { question: { type: String, maxlength: 200 }, answer: { type: String, maxlength: 600 } },
  { _id: false }
);

const prospectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 }, // negocio
    contactName: { type: String, trim: true, maxlength: 80, default: '' },
    phone: { type: String, trim: true, maxlength: 30, default: '' },
    instagram: { type: String, trim: true, maxlength: 80, default: '' },
    niche: { type: String, trim: true, maxlength: 60, default: '' },
    city: { type: String, trim: true, maxlength: 60, default: '' },
    website: { type: String, trim: true, maxlength: 300, default: '' },
    // Minutos que tardó el negocio en contestar una pregunta por WhatsApp (gancho del mensaje).
    responseMinutes: { type: Number, min: 0, max: 60 * 24 * 14, default: null },
    status: { type: String, enum: PROSPECT_STATUSES, default: 'nuevo', index: true },
    lostReason: { type: String, trim: true, maxlength: 200, default: '' },
    sentAt: { type: Date, default: null },
    followUpAt: { type: Date, default: null },
    notes: [
      {
        text: { type: String, maxlength: 2000 },
        at: { type: Date, default: Date.now },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        byName: { type: String, maxlength: 80, default: '' },
        _id: false,
      },
    ],
    // Bot de demostración (mismo formato que "Pruébalo con tu negocio").
    demo: {
      slug: { type: String, required: true, unique: true },
      sector: { type: String, maxlength: 60, default: '' },
      botName: { type: String, maxlength: 60, default: '' },
      summary: { type: String, maxlength: 600, default: '' },
      hours: { type: String, maxlength: 200, default: '' },
      location: { type: String, maxlength: 200, default: '' },
      basePricing: { type: String, maxlength: 300, default: '' },
      services: { type: [String], default: [] },
      faqs: { type: [faqSchema], default: [] },
      views: { type: Number, default: 0 },
      firstViewedAt: { type: Date, default: null },
      lastViewedAt: { type: Date, default: null },
      messages: { type: Number, default: 0 },
      lastMessageAt: { type: Date, default: null },
      signups: { type: Number, default: 0 }, // clics en "Actívalo gratis"
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

prospectSchema.index({ updatedAt: -1 });

export const Prospect = mongoose.model('Prospect', prospectSchema);
