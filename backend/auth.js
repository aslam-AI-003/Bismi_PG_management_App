// Authentication helpers: password hashing, JWT, login lockout, access rules.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const supabase = require('./database');

let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is required in production.');
  }
  JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('⚠️  JWT_SECRET not set. Using a random secret; logins reset on every restart.');
}

const TOKEN_TTL = { admin: '12h', tenant: '30d' };

const hashPassword = (plain) => bcrypt.hash(String(plain), 10);
const verifyPassword = (plain, hash) => bcrypt.compare(String(plain), hash);

const digitsOnly = (v) => String(v || '').replace(/\D/g, '');
// Tenant default password = last 4 digits of the phone number
const defaultTenantPassword = (phone) => digitsOnly(phone).slice(-4);

function signToken({ role, id, name, mustChangePassword = false }) {
  return jwt.sign({ role, id, name, mcp: mustChangePassword }, JWT_SECRET, { expiresIn: TOKEN_TTL[role] });
}

// ---------- Login lockout (stored in Supabase so it works across serverless instances) ----------
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

async function getAttempt(key) {
  const { data, error } = await supabase.from('login_attempts').select('*').eq('key', key).maybeSingle();
  if (error) { console.error('login_attempts unavailable (run migration 003):', error.message); return null; }
  return data;
}

async function isLocked(key) {
  const row = await getAttempt(key);
  return !!(row && row.locked_until && new Date(row.locked_until).getTime() > Date.now());
}

async function recordFail(key) {
  const row = await getAttempt(key);
  const expired = row && row.locked_until && new Date(row.locked_until).getTime() <= Date.now();
  const count = (row && !expired ? row.fail_count : 0) + 1;
  const locked = count >= MAX_FAILS;
  await supabase.from('login_attempts').upsert({
    key,
    fail_count: locked ? 0 : count,
    locked_until: locked ? new Date(Date.now() + LOCK_MS).toISOString() : null
  }, { onConflict: 'key' });
}

async function clearFails(key) {
  await supabase.from('login_attempts').delete().eq('key', key);
}

// ---------- Request gate ----------
// Routes reachable without a token. Matched against req.method + req.path under /api.
const PUBLIC_ROUTES = [
  ['POST', /^\/admin\/login$/],
  ['POST', /^\/tenant\/login$/],
  ['GET', /^\/health$/],
  ['GET', /^\/public\/rooms$/]
];

// Routes a logged-in tenant may call. Handlers still check that the tenant only touches their own data.
const TENANT_ROUTES = [
  ['GET', /^\/tenant\/\d+$/],
  ['POST', /^\/tenant\/change-password$/],
  ['POST', /^\/tenant\/seen$/],
  ['GET', /^\/issues\/tenant\/\d+$/],
  ['POST', /^\/issues$/],
  ['PUT', /^\/customers\/\d+$/],
  ['POST', /^\/customers\/\d+\/upload-(id|photo)$/],
  ['POST', /^\/payments\/proof$/]
];

const matches = (list, method, path) => list.some(([m, re]) => m === method && re.test(path));

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Only /cron/* accepts it.
function isCronRequest(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !/^\/cron\//.test(req.path)) return false;
  const given = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function authGate(req, res, next) {
  if (matches(PUBLIC_ROUTES, req.method, req.path)) return next();
  if (isCronRequest(req)) { req.user = { role: 'cron', name: 'System (cron)' }; return next(); }

  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login required' });

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return res.status(401).json({ error: 'Session expired. Please login again.' });
  }
  req.user = { role: payload.role, id: payload.id, name: payload.name || null, mustChangePassword: !!payload.mcp };

  if (req.user.role === 'admin') {
    if (req.user.mustChangePassword && !(req.method === 'POST' && req.path === '/admin/change-password')) {
      return res.status(403).json({ error: 'Please change your password first', code: 'MUST_CHANGE_PASSWORD' });
    }
    return next();
  }
  if (req.user.role === 'tenant') {
    if (matches(TENANT_ROUTES, req.method, req.path)) return next();
    return res.status(403).json({ error: 'Not allowed' });
  }
  return res.status(403).json({ error: 'Not allowed' });
}

// Throws 403 unless the caller is admin or the tenant who owns customerId.
function assertSelfOrAdmin(req, customerId) {
  if (req.user.role === 'admin') return;
  if (req.user.role === 'tenant' && String(req.user.id) === String(customerId)) return;
  const err = new Error('Not allowed');
  err.status = 403;
  throw err;
}

module.exports = {
  hashPassword, verifyPassword, digitsOnly, defaultTenantPassword,
  signToken, isLocked, recordFail, clearFails, authGate, assertSelfOrAdmin
};
