// Audit log: who changed what. Describes API calls in plain words and stores them in Supabase.
const supabase = require('./database');

const SECRET_KEY = /pass|token|secret|hash/i;
const PRIVATE_KEY = /aadhaar/i;

// Copy of the request body that is safe to store: no passwords, no Aadhaar, short values.
function sanitizeBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (SECRET_KEY.test(k)) continue;
    if (PRIVATE_KEY.test(k)) { out[k] = '(hidden)'; continue; }
    if (v === null || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.length > 200 ? v.slice(0, 200) + '…' : v;
    else out[k] = '(data)';
  }
  const text = JSON.stringify(out);
  return text.length > 1500 ? { note: 'details too long to store' } : out;
}

const money = (n) => (n === undefined || n === null || n === '' ? '' : ` ₹${n}`);

// [method, path pattern, (match, body) => sentence]. First match wins.
const RULES = [
  ['POST', /^\/customers$/, (m, b) => `Added tenant ${b.name || ''}`.trim()],
  ['POST', /^\/customers\/(\d+)\/checkout$/, (m) => `Checked out tenant #${m[1]} (settlement)`],
  ['POST', /^\/customers\/(\d+)\/reset-password$/, (m) => `Reset password of tenant #${m[1]}`],
  ['POST', /^\/customers\/(\d+)\/upload-(id|photo)$/, (m) => `Uploaded ${m[2] === 'id' ? 'ID proof' : 'photo'} for tenant #${m[1]}`],
  ['PUT', /^\/customers\/(\d+)$/, (m, b) => b.status === 'Vacated' ? `Checked out tenant #${m[1]}` : `Updated tenant #${m[1]} (${Object.keys(b).join(', ')})`],
  ['DELETE', /^\/customers\/(\d+)$/, (m) => `Deleted tenant #${m[1]}`],
  ['POST', /^\/payments$/, (m, b) => `Recorded payment${money(b.amount)} for tenant #${b.customer_id} (${b.status || 'Paid'})`],
  ['POST', /^\/payments\/generate-rent$/, (m, b) => `Generated rent bills for ${b.month} ${b.year}`],
  ['POST', /^\/payments\/proof$/, () => 'Tenant uploaded a payment screenshot'],
  ['POST', /^\/payments\/(\d+)\/review$/, (m, b) => `Payment #${m[1]} marked ${b.action === 'paid' ? 'PAID' : 'UNPAID'} after screenshot check`],
  ['POST', /^\/payments\/(\d+)\/reminded$/, (m) => `Sent WhatsApp reminder for payment #${m[1]}`],
  ['PUT', /^\/payments\/(\d+)$/, (m, b) => `Updated payment #${m[1]}${b.status ? ` (status ${b.status})` : ''}`],
  ['DELETE', /^\/payments\/(\d+)$/, (m) => `Deleted payment #${m[1]}`],
  ['POST', /^\/rooms$/, (m, b) => `Added room ${b.room_number || ''}`.trim()],
  ['POST', /^\/rooms\/(\d+)\/photos$/, (m) => `Added photo to room #${m[1]}`],
  ['POST', /^\/rooms\/(\d+)\/photos\/remove$/, (m) => `Removed photo from room #${m[1]}`],
  ['PUT', /^\/rooms\/(\d+)$/, (m, b) => `Updated room #${m[1]} (${Object.keys(b).join(', ')})`],
  ['DELETE', /^\/rooms\/(\d+)$/, (m) => `Deleted room #${m[1]}`],
  ['POST', /^\/electricity$/, (m, b) => `Added electricity reading (room #${b.room_id}, ${b.month} ${b.year})`],
  ['POST', /^\/electricity\/(\d+)\/apply$/, (m) => `Split electricity reading #${m[1]} into tenant bills`],
  ['POST', /^\/electricity\/(\d+)\/unapply$/, (m) => `Undid electricity split #${m[1]}`],
  ['DELETE', /^\/electricity\/(\d+)$/, (m) => `Deleted electricity reading #${m[1]}`],
  ['POST', /^\/expenses$/, (m, b) => `Added expense${money(b.amount)} (${b.category || ''})`],
  ['PUT', /^\/expenses\/(\d+)$/, (m) => `Updated expense #${m[1]}`],
  ['DELETE', /^\/expenses\/(\d+)$/, (m) => `Deleted expense #${m[1]}`],
  ['POST', /^\/issues$/, (m, b) => `Raised issue "${b.title || ''}"`],
  ['PUT', /^\/issues\/(\d+)$/, (m, b) => `Updated issue #${m[1]}${b.status ? ` (status ${b.status})` : ''}`],
  ['DELETE', /^\/issues\/(\d+)$/, (m) => `Deleted issue #${m[1]}`],
  ['POST', /^\/settings\/payment-qr$/, () => 'Uploaded payment QR image'],
  ['POST', /^\/settings\/payment-qr\/remove$/, () => 'Removed payment QR image'],
  ['PUT', /^\/settings$/, (m, b) => `Changed settings (${Object.keys(b).join(', ')})`],
  ['POST', /^\/settlements\/(\d+)\/refund$/, (m) => `Marked settlement #${m[1]} refund as given`],
  ['POST', /^\/admin\/change-password$/, () => 'Admin changed password'],
  ['POST', /^\/tenant\/change-password$/, () => 'Tenant changed password'],
  ['POST', /^\/billing\/publish$/, (m, b) => `Published ${b.month} ${b.year} bills to tenants`],
  ['POST', /^\/billing\/save$/, (m, b) => `Saved monthly bills for ${b.month} ${b.year} (${Array.isArray(b.rows) ? b.rows.length : 0} tenants)`],
  ['GET', /^\/cron\/daily$/, () => 'Daily job ran'],
  ['GET', /^\/export\/(\w+)$/, (m) => `Downloaded ${m[1]} export`]
];

function describe(method, path, body = {}) {
  for (const [mth, re, fn] of RULES) {
    if (mth !== method) continue;
    const m = path.match(re);
    if (m) return { action: fn(m, body || {}), entityId: m[1] && /^\d+$/.test(m[1]) ? Number(m[1]) : null };
  }
  return { action: `${method} ${path}`, entityId: null };
}

const entityOf = (path) => (path.split('/')[1] || '').replace(/s$/, '');

// Which requests are recorded: every change, plus the daily job and data exports.
function shouldLog(method, path) {
  if (path === '/tenant/seen') return false; // happens on every dashboard open: not worth logging
  if (/^\/rooms\/\d+\/plan$/.test(path)) return false; // preview only, nothing changes
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) return true;
  return method === 'GET' && /^\/cron\//.test(path);
}

async function record({ actor, method, path, body, ip, action, entityId, details }) {
  try {
    const base = describe(method, path, body);
    await supabase.from('audit_log').insert({
      actor_role: actor?.role || 'unknown', actor_id: actor?.id ?? null, actor_name: actor?.name || null,
      action: action || base.action, method, path, entity: entityOf(path), entity_id: entityId ?? base.entityId,
      details: details !== undefined ? details : sanitizeBody(body), ip: ip || null
    });
  } catch (e) {
    console.error('audit log failed:', e.message);
  }
}

// Express middleware: records successful changes before the response is sent
// (serverless functions can be frozen right after a response, so we cannot log afterwards).
function auditMiddleware(req, res, next) {
  // Read the path now: inside the route handler req.path includes the /api prefix
  const path = req.path;
  if (!shouldLog(req.method, path)) return next();
  const original = res.json.bind(res);
  res.json = (payload) => {
    if (res.statusCode >= 400 || !req.user) return original(payload);
    // Handlers can set req.auditAction / req.auditDetails to record exactly what changed
    record({
      actor: req.user, method: req.method, path, body: req.body, ip: req.ip,
      action: req.auditAction, details: req.auditDetails
    }).finally(() => original(payload));
    return res;
  };
  next();
}

module.exports = { describe, sanitizeBody, shouldLog, record, auditMiddleware };
