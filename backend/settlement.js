// Checkout settlement math. Pure functions, no DB.
const { MONTH_NAMES } = require('./reminders');

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// Validate admin-entered deductions: [{ label, amount }]. Throws a 400 error on bad input.
function cleanDeductions(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > 20) throw badRequest('Deductions must be a list of up to 20 items');
  return input.map((d) => {
    const label = String(d?.label || '').trim().slice(0, 100);
    const amount = round2(d?.amount);
    if (!label) throw badRequest('Every deduction needs a reason');
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) throw badRequest(`Invalid amount for "${label}"`);
    return { label, amount };
  });
}

function badRequest(message) { return Object.assign(new Error(message), { status: 400 }); }

// bills: unpaid payments [{ id, amount, month, year }]. The deposit pays the oldest bills first,
// then the deductions. A bill the deposit only partly covers is split by the caller using `partial`.
function computeSettlement({ deposit, bills, deductions }) {
  const depositHeld = round2(deposit || 0);
  const sorted = [...bills].sort((a, b) => (a.year - b.year) || (MONTH_NAMES.indexOf(a.month) - MONTH_NAMES.indexOf(b.month)) || (a.id - b.id));
  const duesTotal = round2(sorted.reduce((s, b) => s + Number(b.amount), 0));
  const deductionsTotal = round2(deductions.reduce((s, d) => s + d.amount, 0));
  const totalCharges = round2(duesTotal + deductionsTotal);

  let remaining = depositHeld;
  const fullyCovered = [];
  let partial = null;
  for (const b of sorted) {
    const amt = round2(b.amount);
    if (remaining >= amt) { fullyCovered.push(b.id); remaining = round2(remaining - amt); }
    else if (remaining > 0) { partial = { id: b.id, covered: remaining, left: round2(amt - remaining) }; remaining = 0; }
  }
  const duesAdjusted = round2(duesTotal - sorted.filter(b => !fullyCovered.includes(b.id)).reduce((s, b) => s + Number(b.amount), 0) + (partial ? partial.covered : 0));

  return {
    deposit_held: depositHeld,
    dues_total: duesTotal,
    dues_adjusted: duesAdjusted,
    deductions_total: deductionsTotal,
    refund_amount: round2(Math.max(0, depositHeld - totalCharges)),
    balance_due: round2(Math.max(0, totalCharges - depositHeld)),
    fully_covered_bill_ids: fullyCovered,
    partial
  };
}

module.exports = { computeSettlement, cleanDeductions, round2 };
