// Rent reminder rules + WhatsApp message text. Pure functions (no DB) so they are easy to test.
const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

// Today in India time (Vercel servers run in UTC).
function istToday(now = Date.now()) {
  const d = new Date(now + IST_OFFSET_MS);
  const iso = d.toISOString().slice(0, 10);
  return { iso, year: d.getUTCFullYear(), monthIndex: d.getUTCMonth(), month: MONTH_NAMES[d.getUTCMonth()], day: d.getUTCDate() };
}

const toIstDate = (ts) => new Date(Date.parse(ts) + IST_OFFSET_MS).toISOString().slice(0, 10);
const daysBetween = (fromISO, toISO) => Math.round((Date.parse(toISO) - Date.parse(fromISO)) / DAY_MS);

function readConfig(settings = {}) {
  const num = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };
  return {
    dueDay: Math.min(num(settings.due_day, 10), 28),
    generateDay: Math.min(num(settings.rent_generate_day, 1), 28),
    daysBefore: num(settings.reminder_days_before, 3)
  };
}

const pad = (n) => String(n).padStart(2, '0');
const dueDateFor = (year, monthIndex, dueDay) => `${year}-${pad(monthIndex + 1)}-${pad(dueDay)}`;

// Gap (days) before the same tenant is reminded again
const GAP_DAYS = { upcoming: 3, due: 1, overdue: 2 };

// Returns { stage, days } if this payment needs a reminder today, else null.
// days: negative = days left, positive = days overdue.
function reminderStage(payment, todayISO, cfg) {
  if (payment.status !== 'Pending' || !payment.due_date) return null; // 'Under Review' = tenant already paid, waiting for admin
  const diff = daysBetween(payment.due_date, todayISO);
  if (diff < -cfg.daysBefore) return null;
  const stage = diff < 0 ? 'upcoming' : diff === 0 ? 'due' : 'overdue';
  if (payment.last_reminded_at) {
    const since = daysBetween(toIstDate(payment.last_reminded_at), todayISO);
    if (since < GAP_DAYS[stage]) return null;
  }
  return { stage, days: diff };
}

function formatDue(dateISO) {
  const [y, m, d] = dateISO.split('-').map(Number);
  return `${d} ${MONTH_NAMES[m - 1].slice(0, 3)}`;
}

function buildMessage({ name, payment, stage, days, hostelName, upiId, paymentPhone, bank = '' }) {
  const rentMatch = payment.notes?.match(/Rent: ₹(\d+)/);
  const ebMatch = payment.notes?.match(/EB: ₹(\d+)/);
  const rent = rentMatch ? rentMatch[1] : payment.amount;
  const eb = ebMatch ? ebMatch[1] : '0';
  const due = formatDue(payment.due_date);

  const opening = {
    upcoming: `Unga rent due date ${due} (${Math.abs(days)} naal la). Munnadiye pay pannidunga 🙏`,
    due: `Innaiku (${due}) rent due date. Innum pay aagala. Please pay pannidunga 🙏`,
    overdue: `Unga rent ${days} naal overdue aagiduchu. Yen innum rent pay pannala? 🙏`
  }[stage];

  return `Hi ${name},\n\n🏠 *${hostelName}*\n📅 ${payment.month} ${payment.year}\n\n${opening}\n\n💰 Rent: ₹${rent}\n⚡ EB: ₹${eb}\n━━━━━━━━━━━━\n📊 *Total Due: ₹${payment.amount}*\n\n💳 UPI: ${upiId}${bank}\n📱 Phone: ${paymentPhone}\n\nPay panni, app-la payment screenshot upload pannidunga.\nThank you!`;
}

// First message when a bill is created: what is due and by when.
function buildBillMessage({ name, month, year, rentDue, ebDue, totalDue, dueDateISO, hostelName, upiId, paymentPhone, bank = '' }) {
  const lines = [];
  if (rentDue > 0) lines.push(`💰 Rent: ₹${rentDue}`);
  if (ebDue > 0) lines.push(`⚡ EB: ₹${ebDue}`);
  return `Hi ${name},\n\n🏠 *${hostelName}*\n📅 ${month} ${year} bill\n\n${lines.join('\n')}\n━━━━━━━━━━━━\n📊 *Total: ₹${totalDue}*\n🗓️ Due date: ${formatDue(dueDateISO)}\n\n💳 UPI: ${upiId}${bank}\n📱 Phone: ${paymentPhone}\n\nPay panni, app-la payment screenshot upload pannidunga.\nThank you!`;
}

// UPI apps refuse links / gallery QR for personal accounts above this amount, so bigger bills also get bank details
const UPI_LINK_LIMIT = 2000;

function hasBank(settings) {
  return settings.bank_show === 'true' && !!settings.bank_account_number && !!settings.bank_ifsc && !!settings.bank_account_name;
}

// One WhatsApp line with the bank account, only when the amount is above the UPI limit and the owner turned bank transfer on
function bankLine(settings, amount) {
  if (!(Number(amount) > UPI_LINK_LIMIT) || !hasBank(settings)) return '';
  return `\n🏦 A/c: ${settings.bank_account_number} | IFSC: ${settings.bank_ifsc} | ${settings.bank_account_name}`;
}

module.exports = { UPI_LINK_LIMIT, hasBank, bankLine, istToday, readConfig, dueDateFor, reminderStage, buildMessage, buildBillMessage, daysBetween, MONTH_NAMES };
