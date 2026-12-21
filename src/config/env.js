import dotenv from 'dotenv';

dotenv.config();

/**
 * Carga y valida las variables de entorno una sola vez.
 * Si falta una variable crítica, aborta el arranque con un mensaje claro
 * en lugar de fallar de forma confusa más adelante.
 */
const required = [
  'MONGODB_URI',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
];

const missing = required.filter((key) => !process.env[key]);
if (missing.length > 0) {
  // eslint-disable-next-line no-console
  console.error(
    `\n[ENV] Faltan variables de entorno obligatorias: ${missing.join(', ')}\n` +
      'Copia server/.env.example a server/.env y complétalas.\n'
  );
  process.exit(1);
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',

  // Modo beta: aunque las llaves de Stripe sean de producción (sk_live_), los
  // planes de pago siguen ocultos ("Próximamente") mientras BETA_MODE no sea
  // explícitamente 'false'. Permite dejar Stripe real CONFIGURADO sin lanzar
  // cobros todavía (p.ej. hasta que la conexión real de WhatsApp esté lista).
  // Default: beta ENCENDIDO (a prueba de olvidos).
  betaMode: process.env.BETA_MODE !== 'false',

  mongoUri: process.env.MONGODB_URI,

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessExpires: process.env.JWT_ACCESS_EXPIRES || '15m',
    refreshExpires: process.env.JWT_REFRESH_EXPIRES || '7d',
  },

  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY || '',
    model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
  },

  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY || '',
    // Clave PUBLICABLE (pk_test_…): no es secreta, se envía al cliente para
    // inicializar Stripe.js/Elements. Ponla en server/.env junto a la secreta.
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY || '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  },

  // Inicio de sesión con Google (Sign in with Google). GOOGLE_CLIENT_ID es el
  // "Client ID" del proyecto en Google Cloud (credencial OAuth 2.0, tipo Web).
  // No es secreto (se envía al cliente para inicializar el botón). Si falta, el
  // botón "Continuar con Google" no se muestra.
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
  },

  // Envío de emails transaccionales (comprobantes de compra) vía Resend.
  // RESEND_API_KEY: clave de tu cuenta Resend. EMAIL_FROM: remitente verificado
  // en tu dominio (ej. "RenBotIA <facturacion@tudominio.com>"). Si falta la key,
  // el envío se omite silenciosamente (el resto del flujo no se rompe).
  resend: {
    apiKey: process.env.RESEND_API_KEY || '',
    from: process.env.EMAIL_FROM || 'RenBotIA <onboarding@resend.dev>',
    replyTo: process.env.EMAIL_REPLY_TO || '',
  },

  // URL pública del sitio para enlaces dentro de los emails.
  publicUrl: process.env.PUBLIC_URL || process.env.CLIENT_URL || 'http://localhost:5173',

  // Buzón donde caen los mensajes del formulario de contacto público. Se envía
  // vía Resend (saliente, NO depende del reenvío entrante del dominio). Cae a
  // EMAIL_REPLY_TO o al remitente si no se define. Ponlo a tu correo real en Render.
  contactInbox: process.env.CONTACT_INBOX || process.env.EMAIL_REPLY_TO || '',

  // Envío de SMS (para verificar el número por código). Requiere un proveedor
  // como Twilio. Sin credenciales, la verificación por SMS se OCULTA en el panel
  // (el número se confirma al conectar WhatsApp con Meta).
  sms: {
    enabled: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
  },

  // WhatsApp Cloud API (Meta). Todo opcional: si no está configurado, el webhook
  // responde pero no envía mensajes (el producto sigue funcionando en simulador).
  //  - token:        token de acceso (permanente/sistema) para llamar a la Graph API.
  //  - verifyToken:  cadena que TÚ inventas; Meta la usa para verificar el webhook (GET).
  //  - appSecret:    "App Secret" de tu app de Meta; valida la firma HMAC del webhook.
  //  - apiVersion:   versión de la Graph API (p. ej. v21.0).
  //  - phoneNumberId: id del número por defecto (opcional; cada negocio puede tener el suyo).
  whatsapp: {
    token: process.env.WHATSAPP_TOKEN || '',
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || '',
    appSecret: process.env.WHATSAPP_APP_SECRET || '',
    apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    // Embedded Signup (self-serve: cada cliente conecta SU propio WhatsApp).
    //  - appId:    ID de la app de Meta (no secreto; el cliente lo usa en el SDK).
    //  - configId: "configuration ID" del Facebook Login for Business.
    //  - embeddedEnabled: gatea el módulo de Conexiones hasta que Meta apruebe el
    //    App Review. Mientras sea false, la UI muestra "Próximamente".
    appId: process.env.WHATSAPP_APP_ID || '',
    configId: process.env.WHATSAPP_CONFIG_ID || '',
    embeddedEnabled: process.env.WHATSAPP_EMBEDDED_ENABLED === 'true',
  },

  // Avisos por WhatsApp al DUEÑO (Pro/Elite): se envían con plantilla desde el
  // número de RenBotIA (phone_number_id). Sin él, solo hay avisos por correo.
  ownerAlerts: {
    phoneNumberId: process.env.OWNER_ALERTS_PHONE_NUMBER_ID || '',
    dailyMax: Number(process.env.OWNER_ALERTS_DAILY_MAX) || 30,
  },

  // API de Conversiones de Meta (eventos de registro/canal/pago desde el servidor).
  metaCapi: {
    pixelId: process.env.META_PIXEL_ID || '',
    token: process.env.META_CAPI_TOKEN || '',
    apiVersion: process.env.META_CAPI_API_VERSION || 'v26.0',
    testCode: process.env.META_CAPI_TEST_CODE || '',
  },

  // Embudo comercial: correos del equipo que recibe avisos de nuevos registros y
  // del reporte semanal (separados por coma).
  funnel: {
    alertEmails: (process.env.SALES_ALERT_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean),
    reportEmails: (process.env.FUNNEL_REPORT_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean),
    // Enlace para agendar la conexión asistida (Calendly, Google Calendar…). Sin él, /contacto.
    bookingUrl: process.env.SUPPORT_BOOKING_URL || '',
    // Correos de ayuda a quien no conectó un canal (CONNECT_NUDGES_ENABLED=false los apaga).
    nudgesEnabled: process.env.CONNECT_NUDGES_ENABLED !== 'false',
  },

  // Facebook Messenger (Fase 3 multicanal). Usa la MISMA app de Meta que WhatsApp
  // (appId/appSecret/versión se toman de `whatsapp`). Solo agrega:
  //  - messengerEnabled: gatea la conexión hasta que Meta apruebe `pages_messaging`.
  //  - messengerConfigId: configuración de Facebook Login for Business para Páginas.
  facebook: {
    messengerEnabled: process.env.FACEBOOK_MESSENGER_ENABLED === 'true',
    messengerConfigId: process.env.FACEBOOK_MESSENGER_CONFIG_ID || '',
    // Correos (separados por coma) que ven Messenger aunque el flag esté apagado:
    // para grabar el video y que el revisor de Meta pruebe, sin abrirlo a todos.
    messengerAllowlist: (process.env.FACEBOOK_MESSENGER_ALLOWLIST || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    // Instagram DMs (API de Instagram con inicio de sesión de Facebook): gate propio
    // hasta que Meta apruebe `instagram_manage_messages`, y su config de FB Login
    // (activos: Páginas + cuentas de Instagram). La allowlist de arriba aplica
    // también a Instagram (dueño + reviewer).
    instagramEnabled: process.env.FACEBOOK_INSTAGRAM_ENABLED === 'true',
    instagramConfigId: process.env.FACEBOOK_INSTAGRAM_CONFIG_ID || '',
  },
};

export const isProd = env.nodeEnv === 'production';
