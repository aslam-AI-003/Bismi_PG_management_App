// Electricity split helpers. Pure functions, no DB.
// Whole rupees only: the bill screens read "Rent: ₹X, EB: ₹Y" from notes with an integer pattern.

// Split a total among n people in whole rupees. The first (total % n) people pay one rupee more.
function splitIntoRupees(total, n) {
  const t = Math.round(Number(total));
  if (!Number.isFinite(t) || t < 0 || !Number.isInteger(n) || n < 1) throw new Error('Invalid split');
  const base = Math.floor(t / n);
  const extra = t - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

// Read rent and EB out of a bill. Bills made by the generator have no notes: whole amount is rent.
function parseBill(payment) {
  const notes = payment.notes || '';
  const rentMatch = notes.match(/Rent: ₹(\d+)/);
  const ebMatch = notes.match(/EB: ₹(\d+)/);
  const eb = ebMatch ? Number(ebMatch[1]) : 0;
  const rent = rentMatch ? Number(rentMatch[1]) : Math.max(0, Number(payment.amount) - eb);
  let suffix = '';
  if (rentMatch || ebMatch) {
    const i = notes.indexOf(' | ');
    suffix = i >= 0 ? notes.slice(i) : '';
  } else if (notes.trim()) {
    suffix = ' | ' + notes.trim();
  }
  return { rent, eb, suffix };
}

const buildNotes = (rent, eb, suffix = '') => `Rent: ₹${rent}, EB: ₹${eb}${suffix}`;

module.exports = { splitIntoRupees, parseBill, buildNotes };
