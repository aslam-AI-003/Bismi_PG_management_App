// Helpers for tenant edits: duplicate-phone check and a readable "what changed" sentence. Pure functions, no DB.

const digits = (v) => String(v || '').replace(/\D/g, '');
const phoneKey = (v) => digits(v).slice(-10);

// An Active tenant (other than exceptId) who already uses this phone number, or null.
function findPhoneConflict(activeTenants, phone, exceptId = null) {
  const key = phoneKey(phone);
  if (key.length < 10) return null;
  return activeTenants.find(t => String(t.id) !== String(exceptId) && phoneKey(t.phone) === key) || null;
}

const LABELS = {
  name: 'name', phone: 'phone', email: 'email', emergency_name: 'emergency name', emergency_contact: 'emergency phone',
  address: 'address', aadhaar_number: 'Aadhaar', monthly_rent: 'rent', security_deposit: 'deposit', notes: 'notes',
  room_id: 'room', bed_id: 'bed', status: 'status'
};

const norm = (v) => (v === null || v === undefined ? '' : String(v).trim());

// Real differences between the stored row and what is about to be saved.
function diffCustomer(before, update) {
  const changes = [];
  for (const [field, to] of Object.entries(update)) {
    if (!LABELS[field]) continue;
    if (norm(before[field]) !== norm(to)) changes.push({ field, label: LABELS[field], from: before[field] ?? '', to });
  }
  return changes;
}

const show = (field, v) => {
  if (field === 'aadhaar_number') return '(hidden)';
  const s = norm(v);
  return s === '' ? '(empty)' : s.length > 40 ? s.slice(0, 40) + '…' : s;
};

// "Tenant updated own profile: emergency name (empty) → Test Person; address (empty) → 70 Kalyana Nagar"
function describeChanges(role, tenantId, changes) {
  const who = role === 'tenant' ? 'Tenant updated own profile' : `Admin updated tenant #${tenantId}`;
  if (changes.length === 0) return `${who}: saved, nothing changed`;
  return `${who}: ` + changes.map(c => `${c.label} ${show(c.field, c.from)} → ${show(c.field, c.to)}`).join('; ');
}

// Same list stored as data (Aadhaar hidden)
const changeDetails = (changes) => Object.fromEntries(changes.map(c => [c.field, { from: show(c.field, c.from), to: show(c.field, c.to) }]));

module.exports = { phoneKey, findPhoneConflict, diffCustomer, describeChanges, changeDetails };
