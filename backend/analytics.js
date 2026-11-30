// Dashboard analytics: monthly trend and defaulters. Pure functions, no DB.
const { MONTH_NAMES, daysBetween, dueDateFor } = require('./reminders');

const pad = (n) => String(n).padStart(2, '0');
const lastDayOf = (year, monthIndex) => new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

// The last n calendar months ending with the current one, oldest first.
function lastMonths(today, n = 6) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(today.year, today.monthIndex - i, 1));
    const year = d.getUTCFullYear(), monthIndex = d.getUTCMonth();
    out.push({
      month: MONTH_NAMES[monthIndex], year, monthIndex,
      key: `${year}-${pad(monthIndex + 1)}`,
      start: `${year}-${pad(monthIndex + 1)}-01`,
      end: `${year}-${pad(monthIndex + 1)}-${pad(lastDayOf(year, monthIndex))}`
    });
  }
  return out;
}

// Income = paid bills by bill month. Expense = expenses by expense date.
// Occupancy is rebuilt from check-in / check-out dates (the app keeps no daily history),
// measured at month end, or today for the current month.
function buildTrend({ months, paidPayments, expenses, customers, totalBeds, todayISO }) {
  return months.map((m) => {
    const income = paidPayments
      .filter(p => p.month === m.month && Number(p.year) === m.year)
      .reduce((s, p) => s + Number(p.amount), 0);
    const expense = expenses
      .filter(e => String(e.expense_date || '').slice(0, 7) === m.key)
      .reduce((s, e) => s + Number(e.amount), 0);

    const asOf = m.end < todayISO ? m.end : todayISO;
    const occupied = customers.filter(c =>
      c.check_in_date && c.check_in_date <= asOf && (!c.check_out_date || c.check_out_date > asOf)
    ).length;
    const occupancy = totalBeds > 0 ? Math.min(100, Math.round((occupied / totalBeds) * 100)) : 0;

    return { label: m.month.slice(0, 3), month: m.month, year: m.year, income, expense, profit: income - expense, occupied, occupancy };
  });
}

// Tenants with unpaid bills that are past their due date, biggest balance first.
// Bills with no due date use the due day of their month. 'Under Review' bills are not counted (already paid).
function buildDefaulters({ pendingPayments, todayISO, dueDay }) {
  const byTenant = new Map();
  for (const p of pendingPayments) {
    const c = p.customers;
    if (!c || c.status !== 'Active') continue;
    let due = p.due_date;
    if (!due) {
      const mi = MONTH_NAMES.indexOf(p.month);
      if (mi < 0 || !p.year) continue;
      due = dueDateFor(Number(p.year), mi, dueDay);
    }
    const daysOverdue = daysBetween(due, todayISO);
    if (daysOverdue <= 0) continue;

    const row = byTenant.get(p.customer_id) || {
      customer_id: p.customer_id, name: c.name, phone: c.phone || '', room: c.rooms?.room_number || '',
      total_due: 0, bills: 0, max_days_overdue: 0, months: []
    };
    row.total_due += Number(p.amount);
    row.bills += 1;
    row.max_days_overdue = Math.max(row.max_days_overdue, daysOverdue);
    row.months.push(`${p.month.slice(0, 3)} ${p.year}`);
    byTenant.set(p.customer_id, row);
  }
  return [...byTenant.values()].sort((a, b) => b.total_due - a.total_due || b.max_days_overdue - a.max_days_overdue);
}

module.exports = { lastMonths, buildTrend, buildDefaulters };
