// Monthly bills entry sheet: rules for turning "Rent + EB per tenant" into bill rows. Pure functions, no DB.
const { parseBill, buildNotes } = require('./electricity');

const RENT_TYPES = ['Rent', 'Rent + EB'];
const EB_TYPE = 'Electricity';
const MAX_AMOUNT = 10000000;

const latest = (list) => list.reduce((a, b) => (!a || b.id > a.id ? b : a), null);
const whole = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT ? n : null;
};

// What the sheet shows for one tenant and one month.
function summarize(bills, monthlyRent = 0) {
  const rentBill = latest(bills.filter(b => RENT_TYPES.includes(b.payment_type)));
  const ebBill = latest(bills.filter(b => b.payment_type === EB_TYPE));
  const parsed = rentBill ? parseBill(rentBill) : { rent: Number(monthlyRent) || 0, eb: 0, suffix: '' };
  const ebExtra = ebBill ? Number(ebBill.amount) : 0;

  const rentLocked = !!rentBill && rentBill.status !== 'Pending';
  const ebBillLocked = !!ebBill && ebBill.status !== 'Pending';
  // EB is settled if it sits inside a bill that is already paid, or in a paid separate Electricity bill
  const ebLocked = (rentLocked && parsed.eb > 0) || ebBillLocked;

  // draft = at least one bill the tenant cannot see yet. seen = every published bill has been opened by the tenant.
  const draft = bills.some(b => !b.published_at);
  const published = bills.filter(b => b.published_at);
  const seen = published.length > 0 ? published.every(b => !!b.bill_seen_at) : null;

  let status = null;
  if (bills.length > 0) {
    status = bills.some(b => b.status === 'Under Review') ? 'Under Review' : bills.every(b => b.status === 'Paid') ? 'Paid' : 'Pending';
  }
  return {
    rentBill, ebBill, rentPart: parsed.rent, ebInRent: parsed.eb, suffix: parsed.suffix,
    rent: parsed.rent, eb: parsed.eb + ebExtra,
    rentLocked, ebLocked, ebBillLocked, status, draft, seen,
    total: bills.reduce((s, b) => s + Number(b.amount), 0)
  };
}

// Decide what to write for one tenant. Returns { result, reason?, ops[] }.
// result: 'created' | 'updated' | 'unchanged' | 'skipped'. ops: insert / update / delete on payments.
function planSave(bills, input, ctx) {
  const rent = whole(input.rent), eb = whole(input.eb ?? 0);
  if (rent === null || eb === null) return { result: 'skipped', reason: 'Enter whole rupee amounts', ops: [] };

  const s = summarize(bills, 0);
  const ops = [];
  // New bills start as drafts: tenants cannot see them until the owner taps Publish
  const base = { customer_id: ctx.customerId, month: ctx.month, year: ctx.year, status: 'Pending', due_date: ctx.dueDate, published_at: null };

  // --- Rent bill is already paid or sent for review: only EB can still change, as a separate bill ---
  if (s.rentLocked) {
    if (s.ebLocked) return { result: 'unchanged', ops };
    if (s.ebBill) {                                   // pending Electricity bill
      if (eb === Number(s.ebBill.amount)) return { result: 'unchanged', ops };
      if (eb === 0) return { result: 'skipped', reason: 'To remove this EB bill, delete it in Payments', ops };
      ops.push({ type: 'update', id: s.ebBill.id, patch: { amount: eb, notes: buildNotes(0, eb), bill_seen_at: null } });
      return { result: 'updated', ops };
    }
    if (eb === 0) return { result: 'unchanged', ops };
    ops.push({ type: 'insert', row: { ...base, amount: eb, payment_type: EB_TYPE, invoice_number: ctx.invoice, notes: buildNotes(0, eb) } });
    return { result: 'created', ops };
  }

  // --- Rent bill is missing or still unpaid: keep rent and EB together in one bill ---
  const foldEbBill = !!s.ebBill && !s.ebBillLocked;      // an older pending Electricity bill gets folded in
  const newEb = s.ebLocked ? s.ebInRent : eb;
  const total = rent + newEb;

  if (!s.rentBill) {
    if (total === 0) return { result: 'unchanged', ops };
    if (foldEbBill) ops.push({ type: 'delete', id: s.ebBill.id });
    ops.push({ type: 'insert', row: { ...base, amount: total, payment_type: newEb > 0 ? 'Rent + EB' : 'Rent', invoice_number: ctx.invoice, notes: buildNotes(rent, newEb) } });
    return { result: 'created', ops };
  }

  if (total === 0) return { result: 'skipped', reason: 'Enter an amount, or delete the bill in Payments', ops };
  if (rent === s.rentPart && newEb === s.ebInRent && !foldEbBill) return { result: 'unchanged', ops };
  if (foldEbBill) ops.push({ type: 'delete', id: s.ebBill.id });
  ops.push({
    type: 'update', id: s.rentBill.id,
    patch: { amount: total, payment_type: newEb > 0 ? 'Rent + EB' : 'Rent', notes: buildNotes(rent, newEb, s.suffix), bill_seen_at: null }
  });
  return { result: 'updated', ops };
}

module.exports = { summarize, planSave, RENT_TYPES, EB_TYPE, whole };
