// Printable receipts. Opens a clean page and calls print, so the user can "Save as PDF" on phone or PC.
const HOSTEL = "BISMI MEN'S PLAZA";

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const row = (label, value, cls = '') => `<tr class="${cls}"><td>${esc(label)}</td><td class="r">${value}</td></tr>`;

const STYLE = `
  body{font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#222}
  h1{font-size:20px;text-align:center;margin:0}
  .sub{text-align:center;color:#666;font-size:13px;margin:4px 0 16px}
  h2{font-size:16px;text-align:center;border-top:2px solid #222;border-bottom:2px solid #222;padding:6px 0;margin:12px 0}
  table{width:100%;border-collapse:collapse;font-size:14px}
  td{padding:6px 4px;border-bottom:1px solid #eee;vertical-align:top}
  td.r{text-align:right;white-space:nowrap}
  tr.total td{font-weight:bold;border-top:2px solid #222;border-bottom:2px solid #222;font-size:15px}
  tr.sec td{background:#f5f5f5;font-weight:bold}
  .foot{margin-top:24px;font-size:12px;color:#666;text-align:center}
  .sign{display:flex;justify-content:space-between;margin-top:48px;font-size:12px}
  .sign div{border-top:1px solid #444;padding-top:4px;width:40%;text-align:center}
  @media print{body{padding:0}}`;

export function openPrintable(title, bodyHtml) {
  const w = window.open('', '_blank');
  if (!w) { alert('Please allow pop-ups to print the receipt'); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${bodyHtml}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 400);
}

const header = (title) => `<h1>${esc(HOSTEL)}</h1><div class="sub">PG Management</div><h2>${esc(title)}</h2>`;

export function printSettlementReceipt(s) {
  const deductions = (s.deductions || []).map(d => row('− ' + d.label, money(d.amount))).join('');
  const html = `${header('CHECKOUT SETTLEMENT RECEIPT')}
    <table>
      ${row('Receipt No', esc(s.receipt_number))}
      ${row('Tenant', esc(s.tenant_name))}
      ${row('Room / Bed', esc(s.room_label || '-'))}
      ${row('Check-in', esc(s.check_in_date || '-'))}
      ${row('Check-out', esc(s.check_out_date || '-'))}
      ${row('Monthly rent', money(s.monthly_rent))}
      ${row('Security deposit held', money(s.deposit_held), 'sec')}
      ${row('Unpaid rent / dues', '− ' + money(s.dues_total))}
      ${deductions}
      ${Number(s.balance_due) > 0
        ? row('BALANCE TENANT MUST PAY', money(s.balance_due), 'total')
        : row('REFUND TO TENANT', money(s.refund_amount), 'total')}
      ${s.refund_amount > 0 ? row('Refund status', esc(s.refund_status === 'Refunded' ? `Paid on ${s.refunded_on || ''} (${s.refund_method || ''})` : `Pending${s.refund_method ? ' via ' + s.refund_method : ''}`)) : ''}
      ${s.notes ? row('Notes', esc(s.notes)) : ''}
    </table>
    <div class="sign"><div>Tenant signature</div><div>Manager signature</div></div>
    <div class="foot">Thank you for staying with us. 🙏</div>`;
  openPrintable('Settlement ' + s.receipt_number, html);
}

export function printPaymentReceipt(payment, tenant) {
  const rentMatch = payment.notes?.match(/Rent: ₹(\d+)/);
  const ebMatch = payment.notes?.match(/EB: ₹(\d+)/);
  const rent = rentMatch ? rentMatch[1] : payment.amount;
  const eb = ebMatch ? ebMatch[1] : '0';
  const html = `${header('RENT RECEIPT')}
    <table>
      ${row('Invoice', esc(payment.invoice_number || '-'))}
      ${row('Tenant', esc(tenant.name))}
      ${row('Room', esc(tenant.room_number || '-'))}
      ${row('Month', esc(`${payment.month} ${payment.year}`))}
      ${row('Rent', money(rent))}
      ${row('Electricity (EB)', money(eb))}
      ${row('TOTAL', money(payment.amount), 'total')}
      ${row('Status', esc(payment.status))}
      ${row('Paid via', esc(payment.payment_method || '-'))}
      ${row('Paid on', esc(payment.payment_date || '-'))}
    </table>
    <div class="foot">Thank you! 🙏</div>`;
  openPrintable('Receipt ' + (payment.invoice_number || ''), html);
}

export function printMoveInReceipt(c) {
  const html = `${header('MOVE-IN RECEIPT')}
    <table>
      ${row('Tenant', esc(c.name))}
      ${row('Phone', esc(c.phone))}
      ${row('Room / Bed', esc([c.room_number, c.bed_number].filter(Boolean).join(' / ') || '-'))}
      ${row('Check-in date', esc(c.check_in_date || '-'))}
      ${row('Monthly rent', money(c.monthly_rent))}
      ${row('Security deposit (refundable)', money(c.security_deposit), 'total')}
    </table>
    <p style="font-size:12px;color:#555">The security deposit is refunded at checkout after adjusting unpaid rent and any damages.</p>
    <div class="sign"><div>Tenant signature</div><div>Manager signature</div></div>`;
  openPrintable('Move-in ' + c.name, html);
}

export function printMonthlyReport(r) {
  const expenseRows = (r.expenses || []).map(e => row(e.category, money(e.total))).join('');
  const payRows = (r.payments || []).map(p => `<tr><td>${esc(p.customer_name)} <span style="color:#777">${esc(p.room_number || '')}</span></td><td class="r">${money(p.amount)}</td><td class="r">${esc(p.status)}</td></tr>`).join('');
  const html = `${header('MONTHLY REPORT: ' + String(r.month).toUpperCase() + ' ' + r.year)}
    <table>
      ${row('Rent collected', money(r.rentCollected), 'sec')}
      ${row('Rent pending', money(r.rentPending))}
      ${row('Total expenses', money(r.totalExpense))}
      ${row('NET INCOME', money(r.netIncome), 'total')}
    </table>
    ${expenseRows ? `<h2>Expenses</h2><table>${expenseRows}</table>` : ''}
    <h2>Occupancy</h2>
    <table>
      ${row('Total beds', esc(r.occupancy.total))}
      ${row('Occupied', esc(r.occupancy.occupied))}
      ${row('Vacant', esc(r.occupancy.vacant))}
      ${row('Active tenants', esc(r.activeCustomers))}
    </table>
    <h2>Payments (${(r.payments || []).length})</h2>
    <table>${payRows || '<tr><td>No payments</td></tr>'}</table>`;
  openPrintable('Report ' + r.month + ' ' + r.year, html);
}
