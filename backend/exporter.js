// Excel export and full backup. Builds .xlsx files with exceljs.
const ExcelJS = require('exceljs');
const supabase = require('./database');
const { MONTH_NAMES } = require('./reminders');

const PAGE = 1000; // Supabase returns at most 1000 rows per request

async function fetchAll(table, select = '*', orderCol = 'id', apply = (q) => q) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await apply(supabase.from(table).select(select)).order(orderCol).range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

// ---------- Workbook ----------
const plain = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);

async function toBuffer(sheets) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bismi PG Management';
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    ws.columns = s.columns.map(c => ({ header: c.header, key: c.key, width: c.width || 16 }));
    // Text is always written as text, so a name like "=1+1" can never run as an Excel formula.
    s.rows.forEach(r => ws.addRow(Object.fromEntries(s.columns.map(c => [c.key, plain(r[c.key])]))));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    if (s.rows.length > 0) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s.columns.length } };
  }
  return wb.xlsx.writeBuffer();
}

const col = (header, key, width) => ({ header, key, width });

// ---------- Datasets ----------
async function tenantsSheet() {
  const data = await fetchAll('customers', '*, rooms(room_number), beds(bed_number)');
  return {
    name: 'Tenants',
    columns: [col('ID', 'id', 6), col('Name', 'name', 22), col('Phone', 'phone', 14), col('Email', 'email', 24), col('Room', 'room', 12), col('Bed', 'bed', 14),
      col('Status', 'status', 10), col('Check-in', 'check_in_date', 12), col('Check-out', 'check_out_date', 12), col('Monthly rent', 'monthly_rent', 12),
      col('Security deposit', 'security_deposit', 14), col('Aadhaar', 'aadhaar_number', 16), col('Address', 'address', 30),
      col('Emergency name', 'emergency_name', 18), col('Emergency phone', 'emergency_contact', 15), col('Notes', 'notes', 30)],
    rows: data.map(c => ({ ...c, room: c.rooms?.room_number || '', bed: c.beds?.bed_number || '' }))
  };
}

async function paymentsSheet({ month, year } = {}) {
  const data = await fetchAll('payments', '*, customers(name, rooms(room_number))', 'id',
    (q) => { let x = q; if (month) x = x.eq('month', month); if (year) x = x.eq('year', Number(year)); return x; });
  return {
    name: 'Payments',
    columns: [col('ID', 'id', 6), col('Tenant', 'tenant', 22), col('Room', 'room', 12), col('Month', 'month', 11), col('Year', 'year', 7), col('Type', 'payment_type', 13),
      col('Amount', 'amount', 11), col('Status', 'status', 13), col('Method', 'payment_method', 16), col('Paid on', 'payment_date', 12), col('Due date', 'due_date', 12),
      col('Invoice', 'invoice_number', 22), col('Reminders sent', 'reminder_count', 14), col('Notes', 'notes', 34)],
    rows: data.map(p => ({ ...p, tenant: p.customers?.name || '', room: p.customers?.rooms?.room_number || '' }))
  };
}

async function expensesSheet({ start, end } = {}) {
  const data = await fetchAll('expenses', '*', 'id', (q) => { let x = q; if (start) x = x.gte('expense_date', start); if (end) x = x.lte('expense_date', end); return x; });
  return {
    name: 'Expenses',
    columns: [col('ID', 'id', 6), col('Date', 'expense_date', 12), col('Category', 'category', 16), col('Description', 'description', 30), col('Vendor', 'vendor', 18),
      col('Amount', 'amount', 11), col('Method', 'payment_method', 14), col('Notes', 'notes', 30)],
    rows: data
  };
}

async function electricitySheet() {
  const data = await fetchAll('electricity', '*, rooms(room_number)');
  return {
    name: 'Electricity',
    columns: [col('ID', 'id', 6), col('Room', 'room', 12), col('Month', 'month', 11), col('Year', 'year', 7), col('Previous', 'previous_reading', 10), col('Current', 'current_reading', 10),
      col('Units', 'units_consumed', 8), col('Rate', 'rate_per_unit', 8), col('Total', 'total_amount', 11), col('Status', 'status', 10)],
    rows: data.map(e => ({ ...e, room: e.rooms?.room_number || '' }))
  };
}

async function simpleSheet(name, table, columns, orderCol = 'id') {
  return { name, columns, rows: await fetchAll(table, '*', orderCol) };
}

async function monthlySheets(month, year) {
  const monthIndex = MONTH_NAMES.indexOf(month);
  const mm = String(monthIndex + 1).padStart(2, '0');
  const last = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const [pay, exp] = await Promise.all([
    paymentsSheet({ month, year }),
    expensesSheet({ start: `${year}-${mm}-01`, end: `${year}-${mm}-${last}` })
  ]);
  const sum = (rows, f) => rows.filter(f).reduce((s, r) => s + Number(r.amount), 0);
  const collected = sum(pay.rows, p => p.status === 'Paid');
  const pending = sum(pay.rows, p => p.status !== 'Paid');
  const expenses = sum(exp.rows, () => true);
  const summary = {
    name: 'Summary',
    columns: [col('Item', 'item', 28), col('Amount (₹)', 'value', 16)],
    rows: [
      { item: `Report for ${month} ${year}`, value: '' },
      { item: 'Rent collected', value: collected },
      { item: 'Rent pending / under review', value: pending },
      { item: 'Expenses', value: expenses },
      { item: 'Net income (collected − expenses)', value: collected - expenses }
    ]
  };
  return [summary, pay, exp];
}

// type: tenants | payments | expenses | electricity | monthly | backup
async function buildExport(type, { month, year, today }) {
  const stamp = today;
  switch (type) {
    case 'tenants': return { filename: `bismi-tenants-${stamp}.xlsx`, sheets: [await tenantsSheet()] };
    case 'payments': return { filename: `bismi-payments-${[year, month].filter(Boolean).join('-') || stamp}.xlsx`, sheets: [await paymentsSheet({ month, year })] };
    case 'expenses': return { filename: `bismi-expenses-${stamp}.xlsx`, sheets: [await expensesSheet()] };
    case 'electricity': return { filename: `bismi-electricity-${stamp}.xlsx`, sheets: [await electricitySheet()] };
    case 'monthly': return { filename: `bismi-report-${year}-${month}.xlsx`, sheets: await monthlySheets(month, year) };
    case 'backup': {
      const settings = await simpleSheet('Settings', 'settings', [col('Key', 'key', 24), col('Value', 'value', 40)]);
      settings.rows = settings.rows.filter(r => !String(r.key).startsWith('admin_'));
      return {
        filename: `bismi-backup-${stamp}.xlsx`,
        sheets: [
          { name: 'About', columns: [col('Bismi PG backup', 'a', 90)], rows: [{ a: `Created ${stamp}. Contains Aadhaar numbers and phone numbers. Keep this file private.` }] },
          await tenantsSheet(), await paymentsSheet(), await expensesSheet(), await electricitySheet(),
          await simpleSheet('Rooms', 'rooms', [col('ID', 'id', 6), col('Room', 'room_number', 14), col('Floor', 'floor', 7), col('Type', 'room_type', 10), col('Sharing', 'sharing_type', 9), col('Beds', 'total_beds', 7), col('Rent per bed', 'rent_per_bed', 12), col('Status', 'status', 18), col('Note', 'maintenance_note', 28)]),
          await simpleSheet('Beds', 'beds', [col('ID', 'id', 6), col('Room ID', 'room_id', 9), col('Bed', 'bed_number', 18), col('Status', 'status', 10), col('Tenant ID', 'customer_id', 10)]),
          await simpleSheet('Issues', 'issues', [col('ID', 'id', 6), col('Tenant ID', 'customer_id', 10), col('Title', 'title', 28), col('Category', 'category', 12), col('Priority', 'priority', 10), col('Status', 'status', 12), col('Description', 'description', 34), col('Admin response', 'admin_response', 30), col('Created', 'created_at', 22)]),
          await simpleSheet('Settlements', 'settlements', [col('ID', 'id', 6), col('Receipt', 'receipt_number', 20), col('Tenant', 'tenant_name', 20), col('Check-out', 'check_out_date', 12), col('Deposit', 'deposit_held', 10), col('Dues', 'dues_total', 10), col('Deductions', 'deductions_total', 11), col('Refund', 'refund_amount', 10), col('Balance due', 'balance_due', 11), col('Refund status', 'refund_status', 13), col('Deductions detail', 'deductions', 40)]),
          settings
        ]
      };
    }
    default: return null;
  }
}

module.exports = { buildExport, toBuffer, fetchAll };
