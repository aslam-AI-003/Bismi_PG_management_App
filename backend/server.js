// Bismi PG Backend v3.0 - Supabase PostgreSQL + Production Ready
try { require('dotenv').config(); } catch (e) { /* dotenv optional in production */ }
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const auth = require('./auth');
const { signFields, saveFile } = require('./storage');

const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy; needed for correct per-IP rate limiting
const PORT = process.env.PORT || 3001;

// ==================== MIDDLEWARE ====================

// Security headers
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

// CORS - Allow frontend origins
const allowedOrigins = [
  'http://localhost:3000',
  'https://bismi-pg-app.vercel.app',
  'https://bismi-pg-management-app.vercel.app',
  ...(process.env.FRONTEND_URL || '').split(',').map(u => u.trim().replace(/\/$/, ''))
].filter(Boolean);

app.use(cors({
  origin: function(origin, callback) {
    // No Origin header = same-origin or non-browser request (curl, cron)
    if (!origin || allowedOrigins.includes(origin.replace(/\/$/, ''))) return callback(null, true);
    callback(null, false);
  }
}));

app.use(express.json({ limit: '10mb' }));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200, // max 200 requests per windowMs
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10, // max 10 login attempts per 15 min
  message: { error: 'Too many login attempts, please try again later.' }
});

app.use('/api/', apiLimiter);
app.use('/api/admin/login', authLimiter);
app.use('/api/tenant/login', authLimiter);

// Every /api route needs a valid token except the public ones listed in auth.js
app.use('/api', auth.authGate);

// File upload config (memory storage for Supabase upload)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 }, // 4MB max (Vercel request limit is 4.5MB)
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      const err = new Error('Only images (JPEG, PNG, WebP) and PDF files are allowed');
      err.status = 400;
      cb(err);
    }
  }
});

// Database (Supabase client)
const supabase = require('./database');

// ==================== ERROR HANDLER ====================
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

const FILE_FIELDS = ['photo', 'id_proof_photo', 'aadhaar_photo'];

// Remove secrets from a customer row and swap stored files for signed URLs.
async function publicCustomers(rows) {
  const list = (Array.isArray(rows) ? rows : [rows]).filter(Boolean);
  list.forEach(c => { delete c.password_hash; });
  await signFields(list, FILE_FIELDS);
  return rows;
}

// ==================== DASHBOARD ====================
app.get('/api/dashboard', asyncHandler(async (req, res) => {
  const { data: rooms } = await supabase.from('rooms').select('id');
  const totalRooms = rooms?.length || 0;

  const { data: beds } = await supabase.from('beds').select('id, status');
  const totalBeds = beds?.length || 0;
  const occupiedBeds = beds?.filter(b => b.status === 'Occupied').length || 0;
  const vacantBeds = totalBeds - occupiedBeds;

  const { data: activeCustomersData } = await supabase.from('customers').select('id').eq('status', 'Active');
  const activeCustomers = activeCustomersData?.length || 0;

  const currentMonth = new Date().toLocaleString('default', { month: 'long' });
  const currentYear = new Date().getFullYear();

  const { data: paidPayments } = await supabase
    .from('payments')
    .select('amount')
    .eq('month', currentMonth)
    .eq('year', currentYear)
    .eq('status', 'Paid');
  const monthlyIncome = paidPayments?.reduce((sum, p) => sum + Number(p.amount), 0) || 0;

  // Monthly expenses
  const monthStr = String(new Date().getMonth() + 1).padStart(2, '0');
  const startDate = `${currentYear}-${monthStr}-01`;
  const endDate = `${currentYear}-${monthStr}-31`;
  const { data: monthExpenses } = await supabase
    .from('expenses')
    .select('amount')
    .gte('expense_date', startDate)
    .lte('expense_date', endDate);
  const monthlyExpense = monthExpenses?.reduce((sum, e) => sum + Number(e.amount), 0) || 0;

  const { data: pendingPaymentsData } = await supabase
    .from('payments')
    .select('amount')
    .in('status', ['Pending', 'Under Review']);
  const pendingPayments = pendingPaymentsData?.reduce((sum, p) => sum + Number(p.amount), 0) || 0;

  res.json({
    totalRooms,
    totalBeds,
    occupiedBeds,
    vacantBeds,
    activeCustomers,
    monthlyIncome,
    monthlyExpense,
    pendingPayments,
    occupancyRate: totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0
  });
}));

// ==================== ROOMS ====================
app.get('/api/rooms', asyncHandler(async (req, res) => {
  const { data: rooms, error } = await supabase
    .from('rooms')
    .select('*')
    .order('room_number');
  
  if (error) throw error;

  // Get occupied bed counts
  const { data: beds } = await supabase.from('beds').select('room_id, status');
  const roomsWithOccupancy = rooms.map(room => ({
    ...room,
    occupied_beds: beds?.filter(b => b.room_id === room.id && b.status === 'Occupied').length || 0
  }));

  res.json(roomsWithOccupancy);
}));

app.get('/api/rooms/:id', asyncHandler(async (req, res) => {
  const { data: room, error } = await supabase
    .from('rooms')
    .select('*')
    .eq('id', req.params.id)
    .single();
  
  if (error) throw error;

  const { data: beds } = await supabase
    .from('beds')
    .select('*, customers(name, phone)')
    .eq('room_id', req.params.id);

  const bedsFormatted = beds?.map(b => ({
    ...b,
    customer_name: b.customers?.name || null,
    customer_phone: b.customers?.phone || null,
    customers: undefined
  })) || [];

  res.json({ ...room, beds: bedsFormatted });
}));

app.post('/api/rooms', asyncHandler(async (req, res) => {
  const { room_number, floor, room_type, sharing_type, total_beds, rent_per_bed } = req.body;
  
  const { data: room, error } = await supabase
    .from('rooms')
    .insert({
      room_number,
      floor: floor || 1,
      room_type: room_type || 'Non-AC',
      sharing_type,
      total_beds,
      rent_per_bed: rent_per_bed || 0
    })
    .select()
    .single();
  
  if (error) throw error;

  // Create beds
  const bedInserts = [];
  for (let b = 1; b <= total_beds; b++) {
    bedInserts.push({ room_id: room.id, bed_number: `${room_number} - Bed ${b}` });
  }
  await supabase.from('beds').insert(bedInserts);

  res.json({ id: room.id, message: 'Room added successfully' });
}));

app.put('/api/rooms/:id', asyncHandler(async (req, res) => {
  const { room_number, floor, room_type, sharing_type, rent_per_bed, status, maintenance_note } = req.body;
  
  // Build update object with only provided fields
  const updateData = {};
  if (room_number !== undefined) updateData.room_number = room_number;
  if (floor !== undefined) updateData.floor = floor;
  if (room_type !== undefined) updateData.room_type = room_type;
  if (sharing_type !== undefined) updateData.sharing_type = sharing_type;
  if (rent_per_bed !== undefined) updateData.rent_per_bed = rent_per_bed;
  if (status !== undefined) updateData.status = status;
  if (maintenance_note !== undefined) updateData.maintenance_note = maintenance_note;

  const { error } = await supabase
    .from('rooms')
    .update(updateData)
    .eq('id', req.params.id);
  
  if (error) {
    if (error.code === '23505') {
      return res.status(400).json({ error: 'Room number already exists' });
    }
    throw error;
  }
  res.json({ message: 'Room updated successfully' });
}));

app.delete('/api/rooms/:id', asyncHandler(async (req, res) => {
  await supabase.from('beds').delete().eq('room_id', req.params.id);
  const { error } = await supabase.from('rooms').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Room deleted successfully' });
}));

// ==================== CUSTOMERS ====================
app.get('/api/customers', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('customers')
    .select('*, rooms(room_number), beds(bed_number)')
    .order('created_at', { ascending: false });
  
  if (error) throw error;

  const customers = data.map(c => ({
    ...c,
    room_number: c.rooms?.room_number || null,
    bed_number: c.beds?.bed_number || null,
    rooms: undefined,
    beds: undefined
  }));

  await publicCustomers(customers);
  res.json(customers);
}));

app.get('/api/customers/:id', asyncHandler(async (req, res) => {
  const { data: customer, error } = await supabase
    .from('customers')
    .select('*, rooms(room_number), beds(bed_number)')
    .eq('id', req.params.id)
    .single();
  
  if (error) throw error;

  const { data: payments } = await supabase
    .from('payments')
    .select('*')
    .eq('customer_id', req.params.id)
    .order('created_at', { ascending: false });

  await signFields(payments || [], ['proof_url']);
  const result = {
    ...customer,
    room_number: customer.rooms?.room_number || null,
    bed_number: customer.beds?.bed_number || null,
    rooms: undefined,
    beds: undefined,
    payments: payments || []
  };
  await publicCustomers(result);
  res.json(result);
}));

app.post('/api/customers', asyncHandler(async (req, res) => {
  const { name, phone, email, emergency_contact, emergency_name, aadhaar_number, address, room_id, bed_id, check_in_date, security_deposit, monthly_rent, notes } = req.body;
  
  const password_hash = await auth.hashPassword(auth.defaultTenantPassword(phone));
  const { data: customer, error } = await supabase
    .from('customers')
    .insert({
      name, phone, email, emergency_contact, emergency_name, aadhaar_number, address, password_hash,
      room_id: room_id || null,
      bed_id: bed_id || null,
      check_in_date, security_deposit: security_deposit || 0, monthly_rent: monthly_rent || 0, notes
    })
    .select()
    .single();
  
  if (error) throw error;

  // Update bed status
  if (bed_id) {
    await supabase.from('beds').update({ status: 'Occupied', customer_id: customer.id }).eq('id', bed_id);
    try { await supabase.rpc('increment_occupied_beds', { room_id_param: room_id }); } catch(e) {}
  }

  res.json({ id: customer.id, message: 'Customer added successfully' });
}));

app.put('/api/customers/:id', asyncHandler(async (req, res) => {
  auth.assertSelfOrAdmin(req, req.params.id);
  const { name, phone, email, emergency_contact, emergency_name, aadhaar_number, address, room_id, bed_id, monthly_rent, security_deposit, notes, status } = req.body;

  // Tenants may only edit their own contact details
  if (req.user.role === 'tenant') {
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;
    if (email !== undefined) updateData.email = email;
    if (emergency_contact !== undefined) updateData.emergency_contact = emergency_contact;
    if (emergency_name !== undefined) updateData.emergency_name = emergency_name;
    if (address !== undefined) updateData.address = address;
    if (Object.keys(updateData).length > 0) {
      const { error } = await supabase.from('customers').update(updateData).eq('id', req.params.id);
      if (error) throw error;
    }
    return res.json({ message: 'Profile updated successfully' });
  }

  // If checking out
  if (status === 'Vacated') {
    const { data: customer } = await supabase.from('customers').select('*').eq('id', req.params.id).single();
    if (customer && customer.bed_id) {
      // Mark bed as vacant
      await supabase.from('beds').update({ status: 'Vacant', customer_id: null }).eq('id', customer.bed_id);
      // Try to decrement room occupied count (ignore error if function doesn't exist)
      try { await supabase.rpc('decrement_occupied_beds', { room_id_param: customer.room_id }); } catch(e) {}
    }
    // Also clear the bed_id and room_id from the customer record
    await supabase.from('customers')
      .update({ status: 'Vacated', check_out_date: new Date().toISOString().split('T')[0], bed_id: null, room_id: null })
      .eq('id', req.params.id);
  } else {
    // Build update object - only include fields that are provided
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (phone !== undefined) updateData.phone = phone;
    if (email !== undefined) updateData.email = email;
    if (emergency_contact !== undefined) updateData.emergency_contact = emergency_contact;
    if (emergency_name !== undefined) updateData.emergency_name = emergency_name;
    if (aadhaar_number !== undefined) updateData.aadhaar_number = aadhaar_number;
    if (address !== undefined) updateData.address = address;
    if (room_id !== undefined) updateData.room_id = room_id;
    if (bed_id !== undefined) updateData.bed_id = bed_id;
    if (monthly_rent !== undefined) updateData.monthly_rent = monthly_rent;
    if (security_deposit !== undefined) updateData.security_deposit = security_deposit;
    if (notes !== undefined) updateData.notes = notes;
    if (status !== undefined) updateData.status = status;
    
    if (Object.keys(updateData).length > 0) {
      await supabase.from('customers').update(updateData).eq('id', req.params.id);
    }
  }
  
  res.json({ message: 'Customer updated successfully' });
}));

app.delete('/api/customers/:id', asyncHandler(async (req, res) => {
  const { data: customer } = await supabase.from('customers').select('*').eq('id', req.params.id).single();
  if (customer && customer.bed_id) {
    await supabase.from('beds').update({ status: 'Vacant', customer_id: null }).eq('id', customer.bed_id);
    await supabase.rpc('decrement_occupied_beds', { room_id_param: customer.room_id });
  }
  const { error } = await supabase.from('customers').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Customer deleted successfully' });
}));

// ==================== PAYMENTS ====================
app.get('/api/payments', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('payments')
    .select('*, customers(name, phone, room_id, rooms(room_number))')
    .order('created_at', { ascending: false });
  
  if (error) throw error;

  const payments = data.map(p => ({
    ...p,
    customer_name: p.customers?.name || null,
    customer_phone: p.customers?.phone || null,
    room_number: p.customers?.rooms?.room_number || null,
    customers: undefined
  }));

  await signFields(payments, ['proof_url']);
  res.json(payments);
}));

app.post('/api/payments', asyncHandler(async (req, res) => {
  const { customer_id, amount, payment_type, payment_method, payment_date, due_date, month, year, status, late_fee, notes } = req.body;
  const invoice_number = 'INV-' + Date.now();
  
  const { data, error } = await supabase
    .from('payments')
    .insert({
      customer_id, amount, payment_type: payment_type || 'Rent',
      payment_method: payment_method || 'Cash', payment_date, due_date,
      month, year, status: status || 'Paid', invoice_number,
      late_fee: late_fee || 0, notes
    })
    .select()
    .single();
  
  if (error) throw error;
  res.json({ id: data.id, invoice_number, message: 'Payment recorded successfully' });
}));

app.put('/api/payments/:id', asyncHandler(async (req, res) => {
  const { amount, payment_method, payment_date, status, late_fee, notes } = req.body;
  const { error } = await supabase
    .from('payments')
    .update({ amount, payment_method, payment_date, status, late_fee, notes })
    .eq('id', req.params.id);
  
  if (error) throw error;
  res.json({ message: 'Payment updated successfully' });
}));

app.delete('/api/payments/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase.from('payments').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Payment deleted successfully' });
}));

// ---------- Payment proof (tenant uploads UPI screenshot, admin marks Paid / Unpaid) ----------
const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

// Tenant: attach a screenshot to a bill. With no payment_id, uses this month's unpaid bill, or creates one.
app.post('/api/payments/proof', upload.single('proof'), asyncHandler(async (req, res) => {
  if (req.user.role !== 'tenant') return res.status(403).json({ error: 'Only tenants can submit payment proof' });
  if (!req.file) return res.status(400).json({ error: 'Please attach the payment screenshot' });

  const { data: customer } = await supabase.from('customers').select('id, monthly_rent').eq('id', req.user.id).maybeSingle();
  if (!customer) return res.status(404).json({ error: 'Tenant not found' });

  const now = new Date();
  const month = MONTH_NAMES[now.getMonth()];
  const year = now.getFullYear();

  let payment = null;
  if (req.body.payment_id) {
    const { data } = await supabase.from('payments').select('*').eq('id', req.body.payment_id).eq('customer_id', customer.id).maybeSingle();
    if (!data) return res.status(404).json({ error: 'Bill not found' });
    payment = data;
  } else {
    const { data } = await supabase.from('payments').select('*')
      .eq('customer_id', customer.id).eq('month', month).eq('year', year).neq('status', 'Paid')
      .order('created_at', { ascending: false }).limit(1);
    payment = data && data[0];
  }
  if (payment && payment.status === 'Paid') return res.status(400).json({ error: 'This bill is already paid' });

  const path = await saveFile(`payment-proofs/${customer.id}`, req.file);
  const proofFields = { proof_url: path, proof_uploaded_at: new Date().toISOString(), status: 'Under Review', payment_method: 'UPI' };

  if (payment) {
    const { error } = await supabase.from('payments').update(proofFields).eq('id', payment.id);
    if (error) throw error;
    return res.json({ id: payment.id, message: 'Screenshot submitted. Waiting for admin confirmation.' });
  }

  const amount = Number(req.body.amount) > 0 ? Number(req.body.amount) : Number(customer.monthly_rent) || 0;
  const { data: created, error } = await supabase.from('payments').insert({
    customer_id: customer.id, amount, payment_type: 'Rent', month, year,
    invoice_number: 'INV-' + Date.now() + '-' + customer.id, ...proofFields
  }).select().single();
  if (error) throw error;
  res.json({ id: created.id, message: 'Screenshot submitted. Waiting for admin confirmation.' });
}));

// Admin: confirm or reject a payment after checking the screenshot
app.post('/api/payments/:id/review', asyncHandler(async (req, res) => {
  const { action } = req.body || {};
  if (!['paid', 'unpaid'].includes(action)) return res.status(400).json({ error: 'action must be "paid" or "unpaid"' });

  const update = action === 'paid'
    ? { status: 'Paid', payment_date: new Date().toISOString().split('T')[0], reviewed_at: new Date().toISOString() }
    : { status: 'Pending', proof_url: null, proof_uploaded_at: null, reviewed_at: new Date().toISOString() };

  const { data, error } = await supabase.from('payments').update(update).eq('id', req.params.id).select();
  if (error) throw error;
  if (!data || data.length === 0) return res.status(404).json({ error: 'Payment not found' });
  res.json({ message: action === 'paid' ? 'Marked as Paid' : 'Marked as Unpaid' });
}));

// Generate monthly rent for all active customers
app.post('/api/payments/generate-rent', asyncHandler(async (req, res) => {
  const { month, year } = req.body;
  
  const { data: activeCustomers } = await supabase
    .from('customers')
    .select('*')
    .eq('status', 'Active')
    .gt('monthly_rent', 0);
  
  let generated = 0;
  for (const customer of (activeCustomers || [])) {
    // Check if already exists
    const { data: existing } = await supabase
      .from('payments')
      .select('id')
      .eq('customer_id', customer.id)
      .eq('month', month)
      .eq('year', year)
      .eq('payment_type', 'Rent')
      .limit(1);
    
    if (!existing || existing.length === 0) {
      const invoice_number = 'INV-' + Date.now() + '-' + customer.id;
      const monthNum = String(new Date(Date.parse(month + ' 1, 2000')).getMonth() + 1).padStart(2, '0');
      await supabase.from('payments').insert({
        customer_id: customer.id,
        amount: customer.monthly_rent,
        payment_type: 'Rent',
        month, year,
        status: 'Pending',
        invoice_number,
        due_date: `${year}-${monthNum}-05`
      });
      generated++;
    }
  }
  
  res.json({ message: `Rent generated for ${generated} customers`, generated });
}));

// ==================== ELECTRICITY ====================
app.get('/api/electricity', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('electricity')
    .select('*, rooms(room_number)')
    .order('year', { ascending: false })
    .order('created_at', { ascending: false });
  
  if (error) throw error;

  const readings = data.map(e => ({
    ...e,
    room_number: e.rooms?.room_number || null,
    rooms: undefined
  }));

  res.json(readings);
}));

app.post('/api/electricity', asyncHandler(async (req, res) => {
  const { room_id, month, year, previous_reading, current_reading, rate_per_unit } = req.body;
  const units = current_reading - previous_reading;
  const rate = rate_per_unit || 8;
  const total = units * rate;
  
  const { data, error } = await supabase
    .from('electricity')
    .insert({ room_id, month, year, previous_reading, current_reading, units_consumed: units, rate_per_unit: rate, total_amount: total })
    .select()
    .single();
  
  if (error) throw error;
  res.json({ id: data.id, units_consumed: units, total_amount: total, message: 'Reading added successfully' });
}));

app.delete('/api/electricity/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase.from('electricity').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Reading deleted successfully' });
}));

// ==================== EXPENSES ====================
app.get('/api/expenses', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('expenses')
    .select('*')
    .order('expense_date', { ascending: false });
  
  if (error) throw error;
  res.json(data);
}));

app.post('/api/expenses', asyncHandler(async (req, res) => {
  const { category, description, amount, vendor, payment_method, expense_date, notes } = req.body;
  const { data, error } = await supabase
    .from('expenses')
    .insert({ category, description, amount, vendor, payment_method: payment_method || 'Cash', expense_date, notes })
    .select()
    .single();
  
  if (error) throw error;
  res.json({ id: data.id, message: 'Expense added successfully' });
}));

app.put('/api/expenses/:id', asyncHandler(async (req, res) => {
  const { category, description, amount, vendor, payment_method, expense_date, notes } = req.body;
  const { error } = await supabase
    .from('expenses')
    .update({ category, description, amount, vendor, payment_method, expense_date, notes })
    .eq('id', req.params.id);
  
  if (error) throw error;
  res.json({ message: 'Expense updated successfully' });
}));

app.delete('/api/expenses/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase.from('expenses').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Expense deleted successfully' });
}));

// Expense summary
app.get('/api/expenses/summary/:year/:month', asyncHandler(async (req, res) => {
  const { year, month } = req.params;
  const startDate = `${year}-${month.padStart(2, '0')}-01`;
  const endDate = `${year}-${month.padStart(2, '0')}-31`;
  
  const { data: expenses } = await supabase
    .from('expenses')
    .select('category, amount')
    .gte('expense_date', startDate)
    .lte('expense_date', endDate);
  
  // Group by category
  const categoryMap = {};
  (expenses || []).forEach(e => {
    categoryMap[e.category] = (categoryMap[e.category] || 0) + Number(e.amount);
  });
  
  const summary = Object.entries(categoryMap).map(([category, total]) => ({ category, total }));
  const total = summary.reduce((acc, item) => acc + item.total, 0);
  
  res.json({ summary, total });
}));

// ==================== SETTINGS ====================
const isSecretSetting = (key) => key.startsWith('admin_');

app.get('/api/settings', asyncHandler(async (req, res) => {
  const { data, error } = await supabase.from('settings').select('*');
  if (error) throw error;
  
  const settingsObj = {};
  (data || []).forEach(s => { if (!isSecretSetting(s.key)) settingsObj[s.key] = s.value; });
  res.json(settingsObj);
}));

app.put('/api/settings', asyncHandler(async (req, res) => {
  const updates = req.body || {};
  for (const [key, value] of Object.entries(updates)) {
    if (isSecretSetting(key)) continue; // admin credentials are managed via /api/admin/change-password
    await supabase.from('settings').upsert({ key, value }, { onConflict: 'key' });
  }
  res.json({ message: 'Settings updated successfully' });
}));

// ==================== FILE UPLOAD (Supabase Storage, private) ====================
async function uploadCustomerFile(req, res, folder, column, okMessage) {
  auth.assertSelfOrAdmin(req, req.params.id);
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const path = await saveFile(`${folder}/${req.params.id}`, req.file);
  const { error } = await supabase.from('customers').update({ [column]: path }).eq('id', req.params.id);
  if (error) throw error;

  const [signed] = await signFields([{ url: path }], ['url']);
  res.json({ message: okMessage, url: signed.url });
}

app.post('/api/customers/:id/upload-id', upload.single('id_proof'), asyncHandler((req, res) =>
  uploadCustomerFile(req, res, 'id-proofs', 'id_proof_photo', 'ID proof uploaded successfully')));

// Profile Photo Upload
app.post('/api/customers/:id/upload-photo', upload.single('id_proof'), asyncHandler((req, res) =>
  uploadCustomerFile(req, res, 'photos', 'photo', 'Profile photo uploaded successfully')));

// ==================== TENANT PROFILE (Public Shareable) ====================
app.get('/api/tenant/:id', asyncHandler(async (req, res) => {
  auth.assertSelfOrAdmin(req, req.params.id);
  const { data: customer, error } = await supabase
    .from('customers')
    .select('*, rooms(room_number), beds(bed_number)')
    .eq('id', req.params.id)
    .single();
  
  if (error || !customer) return res.status(404).json({ error: 'Tenant not found' });

  const { data: payments } = await supabase
    .from('payments')
    .select('id, amount, payment_type, payment_method, payment_date, month, year, status, invoice_number, notes, proof_url, proof_uploaded_at')
    .eq('customer_id', req.params.id)
    .order('created_at', { ascending: false });
  await signFields(payments || [], ['proof_url']);

  const { data: settingsData } = await supabase.from('settings').select('*');
  const settingsObj = {};
  (settingsData || []).forEach(s => { settingsObj[s.key] = s.value; });

  const tenantOut = {
    ...customer,
    room_number: customer.rooms?.room_number || null,
    bed_number: customer.beds?.bed_number || null,
    rooms: undefined,
    beds: undefined
  };
  await publicCustomers(tenantOut);

  res.json({
    tenant: tenantOut,
    payments: payments || [],
    hostel: {
      name: settingsObj.hostel_name || "BISMI MEN'S PLAZA",
      upi_id: settingsObj.upi_id || '9894092449@jupiteraxis',
      payment_phone: settingsObj.payment_phone || '9894092449',
      owner_phone: settingsObj.owner_phone || '9894092449'
    }
  });
}));

// ==================== BEDS ====================
app.get('/api/beds/vacant', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('beds')
    .select('*, rooms(room_number, sharing_type, rent_per_bed)')
    .eq('status', 'Vacant')
    .order('room_id');
  
  if (error) throw error;

  const beds = (data || []).map(b => ({
    ...b,
    room_number: b.rooms?.room_number || null,
    sharing_type: b.rooms?.sharing_type || null,
    rent_per_bed: b.rooms?.rent_per_bed || 0,
    rooms: undefined
  }));

  res.json(beds);
}));

// WhatsApp link generator
app.get('/api/whatsapp/:phone/:message', (req, res) => {
  const { phone, message } = req.params;
  const cleanPhone = phone.replace(/\D/g, '');
  const waLink = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(message)}`;
  res.json({ link: waLink });
});

// ==================== AUTH - ADMIN ====================
const LOGIN_FAILED = { error: 'Invalid credentials' };
const LOCKED = { error: 'Too many failed attempts. Try again in 15 minutes.' };

app.post('/api/admin/login', asyncHandler(async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const key = `admin:${username}`;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  if (await auth.isLocked(key)) return res.status(429).json(LOCKED);
  await adminReady;

  const { data: admin, error } = await supabase.from('admins').select('*').eq('username', username).maybeSingle();
  if (error) throw error;

  const ok = admin && await auth.verifyPassword(password, admin.password_hash);
  if (!ok) { await auth.recordFail(key); return res.status(401).json(LOGIN_FAILED); }

  await auth.clearFails(key);
  const token = auth.signToken({ role: 'admin', id: admin.id, mustChangePassword: admin.must_change_password });
  res.json({ success: true, role: 'admin', token, must_change_password: admin.must_change_password });
}));

app.post('/api/admin/change-password', asyncHandler(async (req, res) => {
  const { current_password, new_password } = req.body || {};
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Not allowed' });
  if (!new_password || String(new_password).length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }
  const { data: admin } = await supabase.from('admins').select('*').eq('id', req.user.id).maybeSingle();
  if (!admin || !(await auth.verifyPassword(current_password || '', admin.password_hash))) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  if (current_password === new_password) {
    return res.status(400).json({ error: 'New password must be different' });
  }
  const password_hash = await auth.hashPassword(new_password);
  const { error } = await supabase.from('admins').update({ password_hash, must_change_password: false }).eq('id', admin.id);
  if (error) throw error;
  const token = auth.signToken({ role: 'admin', id: admin.id, mustChangePassword: false });
  res.json({ success: true, token, message: 'Password changed successfully' });
}));

// First start: create the admin account from the old settings values (or defaults) and remove the plain-text password.
async function ensureAdmin() {
  const { data: existing, error } = await supabase.from('admins').select('id').limit(1);
  if (error) {
    console.error('❌ "admins" table missing or unreadable. Run backend/migrations/001_auth_and_payment_proof.sql in Supabase SQL Editor.');
    return;
  }
  const { data: rows } = await supabase.from('settings').select('key, value').in('key', ['admin_username', 'admin_password']);
  const legacy = {};
  (rows || []).forEach(r => { legacy[r.key] = r.value; });

  if (!existing || existing.length === 0) {
    const username = String(legacy.admin_username || 'admin').trim().toLowerCase();
    const password = legacy.admin_password || 'bismi2024';
    const usedDefault = !legacy.admin_password || legacy.admin_password === 'bismi2024';
    const password_hash = await auth.hashPassword(password);
    const { error: insErr } = await supabase.from('admins').insert({ username, password_hash, must_change_password: usedDefault });
    if (insErr) { console.error('❌ Could not create admin:', insErr.message); return; }
    console.log(`🔐 Admin account "${username}" created${usedDefault ? ' (default password, change required at first login)' : ''}`);
  }
  if (rows && rows.length > 0) {
    await supabase.from('settings').delete().in('key', ['admin_username', 'admin_password']);
    console.log('🧹 Removed plain-text admin credentials from settings table');
  }
}

// ==================== AUTH - TENANT ====================
// Login = phone number + password. Initial password = last 4 digits of the phone number.
const sanitizeTenantRow = (c) => {
  const out = { ...c, room_number: c.rooms?.room_number || null, bed_number: c.beds?.bed_number || null, rooms: undefined, beds: undefined };
  return out;
};

async function checkTenantPassword(customer, password) {
  if (customer.password_hash) return auth.verifyPassword(password, customer.password_hash);
  // No hash yet (tenant created before this update): accept last 4 digits, then store the hash.
  if (password === auth.defaultTenantPassword(customer.phone)) {
    const hash = await auth.hashPassword(password);
    await supabase.from('customers').update({ password_hash: hash }).eq('id', customer.id);
    return true;
  }
  return false;
}

app.post('/api/tenant/login', asyncHandler(async (req, res) => {
  const phone = auth.digitsOnly(req.body?.phone || req.body?.username).slice(-10);
  const password = String(req.body?.password || '');
  if (phone.length < 10 || !password) return res.status(400).json({ error: 'Enter 10 digit phone number and password' });
  const key = `tenant:${phone}`;
  if (await auth.isLocked(key)) return res.status(429).json(LOCKED);

  const { data: candidates, error } = await supabase
    .from('customers')
    .select('*, rooms(room_number), beds(bed_number)')
    .eq('status', 'Active');
  if (error) throw error;

  const matches = (candidates || []).filter(c => auth.digitsOnly(c.phone).slice(-10) === phone);
  let customer = null;
  for (const c of matches) {
    if (await checkTenantPassword(c, password)) { customer = c; break; }
  }
  if (!customer) { await auth.recordFail(key); return res.status(401).json({ error: 'Invalid phone number or password' }); }

  await auth.clearFails(key);
  const tenant = sanitizeTenantRow(customer);
  await publicCustomers(tenant);
  res.json({ success: true, role: 'tenant', token: auth.signToken({ role: 'tenant', id: customer.id }), tenant });
}));

app.post('/api/tenant/change-password', asyncHandler(async (req, res) => {
  if (req.user.role !== 'tenant') return res.status(403).json({ error: 'Not allowed' });
  const { current_password, new_password } = req.body || {};
  if (!new_password || String(new_password).length < 4) {
    return res.status(400).json({ error: 'New password must be at least 4 characters' });
  }
  const { data: customer } = await supabase.from('customers').select('id, phone, password_hash').eq('id', req.user.id).maybeSingle();
  if (!customer || !(await checkTenantPassword(customer, String(current_password || '')))) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  const password_hash = await auth.hashPassword(new_password);
  const { error } = await supabase.from('customers').update({ password_hash }).eq('id', customer.id);
  if (error) throw error;
  res.json({ message: 'Password changed successfully' });
}));

// Admin resets a tenant's password back to the last 4 digits of their phone
app.post('/api/customers/:id/reset-password', asyncHandler(async (req, res) => {
  const { data: customer } = await supabase.from('customers').select('id, phone').eq('id', req.params.id).maybeSingle();
  if (!customer) return res.status(404).json({ error: 'Tenant not found' });
  const password_hash = await auth.hashPassword(auth.defaultTenantPassword(customer.phone));
  const { error } = await supabase.from('customers').update({ password_hash }).eq('id', customer.id);
  if (error) throw error;
  res.json({ message: 'Password reset to last 4 digits of phone number' });
}));

// ==================== ISSUES / COMPLAINTS ====================
app.get('/api/issues', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('issues')
    .select('*, customers(name, phone, room_id, rooms(room_number))')
    .order('created_at', { ascending: false });
  
  if (error) throw error;

  const issues = (data || []).map(i => ({
    ...i,
    customer_name: i.customers?.name || null,
    customer_phone: i.customers?.phone || null,
    room_number: i.customers?.rooms?.room_number || null,
    customers: undefined
  }));

  res.json(issues);
}));

app.get('/api/issues/tenant/:customerId', asyncHandler(async (req, res) => {
  auth.assertSelfOrAdmin(req, req.params.customerId);
  const { data, error } = await supabase
    .from('issues')
    .select('*')
    .eq('customer_id', req.params.customerId)
    .order('created_at', { ascending: false });
  
  if (error) throw error;
  res.json(data || []);
}));

app.post('/api/issues', asyncHandler(async (req, res) => {
  const { title, description, category, priority } = req.body;
  // A tenant can only raise issues for themselves
  const customer_id = req.user.role === 'tenant' ? req.user.id : req.body.customer_id;
  
  const { data, error } = await supabase
    .from('issues')
    .insert({
      customer_id, title, description,
      category: category || 'General',
      priority: priority || 'Normal',
      status: 'Open'
    })
    .select()
    .single();
  
  if (error) throw error;
  res.json({ id: data.id, message: 'Issue raised successfully' });
}));

app.put('/api/issues/:id', asyncHandler(async (req, res) => {
  const { status, admin_response } = req.body;
  
  const updateData = {};
  if (status) updateData.status = status;
  if (admin_response !== undefined && admin_response !== '') updateData.admin_response = admin_response;
  if (status === 'Resolved') {
    updateData.resolved_at = new Date().toISOString();
  }
  
  console.log('Updating issue', req.params.id, 'with:', updateData);
  
  const { data, error } = await supabase
    .from('issues')
    .update(updateData)
    .eq('id', req.params.id)
    .select();
  
  if (error) {
    console.error('Issue update error:', error);
    return res.status(400).json({ error: error.message });
  }
  
  if (!data || data.length === 0) {
    return res.status(404).json({ error: 'Issue not found' });
  }
  
  res.json({ message: 'Issue updated successfully' });
}));

app.delete('/api/issues/:id', asyncHandler(async (req, res) => {
  const { error } = await supabase.from('issues').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Issue deleted successfully' });
}));

// ==================== MONTHLY REPORT ====================
app.get('/api/reports/monthly/:year/:month', asyncHandler(async (req, res) => {
  const { year, month } = req.params;
  const monthName = new Date(year, parseInt(month) - 1).toLocaleString('default', { month: 'long' });
  const yearNum = parseInt(year);

  // Rent collected
  const { data: paidData } = await supabase
    .from('payments')
    .select('amount')
    .eq('month', monthName)
    .eq('year', yearNum)
    .eq('status', 'Paid');
  const rentCollected = paidData?.reduce((sum, p) => sum + Number(p.amount), 0) || 0;

  // Rent pending
  const { data: pendingData } = await supabase
    .from('payments')
    .select('amount')
    .eq('month', monthName)
    .eq('year', yearNum)
    .in('status', ['Pending', 'Under Review']);
  const rentPending = pendingData?.reduce((sum, p) => sum + Number(p.amount), 0) || 0;

  // Expenses
  const startDate = `${year}-${month.padStart(2, '0')}-01`;
  const endDate = `${year}-${month.padStart(2, '0')}-31`;
  const { data: expensesData } = await supabase
    .from('expenses')
    .select('category, amount')
    .gte('expense_date', startDate)
    .lte('expense_date', endDate);

  const categoryMap = {};
  (expensesData || []).forEach(e => {
    categoryMap[e.category] = (categoryMap[e.category] || 0) + Number(e.amount);
  });
  const expenses = Object.entries(categoryMap).map(([category, total]) => ({ category, total }));
  const totalExpense = expenses.reduce((acc, item) => acc + item.total, 0);

  // Occupancy
  const { data: allBeds } = await supabase.from('beds').select('id, status');
  const totalBeds = allBeds?.length || 0;
  const occupiedBeds = allBeds?.filter(b => b.status === 'Occupied').length || 0;

  // Active tenants
  const { data: activeData } = await supabase.from('customers').select('id').eq('status', 'Active');
  const activeCustomers = activeData?.length || 0;

  // Payment list
  const { data: paymentsList } = await supabase
    .from('payments')
    .select('*, customers(name, room_id, rooms(room_number))')
    .eq('month', monthName)
    .eq('year', yearNum)
    .order('status', { ascending: false });

  const payments = (paymentsList || []).map(p => ({
    ...p,
    customer_name: p.customers?.name || null,
    room_number: p.customers?.rooms?.room_number || null,
    customers: undefined
  }));

  res.json({
    month: monthName,
    year: yearNum,
    rentCollected,
    rentPending,
    totalExpense,
    netIncome: rentCollected - totalExpense,
    expenses,
    occupancy: { total: totalBeds, occupied: occupiedBeds, vacant: totalBeds - occupiedBeds },
    activeCustomers,
    payments
  });
}));

// ==================== WHATSAPP AUTO-REMINDER ====================
// This endpoint can be called by a cron service (e.g., cron-job.org) every 2 days
// URL: https://your-backend.onrender.com/api/reminders/send-pending
// Schedule: Every 2 days (e.g., */2 * * * * in cron)
app.post('/api/reminders/send-pending', asyncHandler(async (req, res) => {
  // Get all pending payments
  const { data: pendingPayments } = await supabase
    .from('payments')
    .select('*, customers(name, phone, room_id, rooms(room_number))')
    .eq('status', 'Pending');

  if (!pendingPayments || pendingPayments.length === 0) {
    return res.json({ message: 'No pending payments found', sent: 0 });
  }

  const { data: settingsData } = await supabase.from('settings').select('*');
  const settings = {};
  (settingsData || []).forEach(s => { settings[s.key] = s.value; });
  const upiId = settings.upi_id || '9894092449@jupiteraxis';
  const paymentPhone = settings.payment_phone || '9894092449';

  const reminders = [];
  
  for (const payment of pendingPayments) {
    const name = payment.customers?.name || 'Tenant';
    const phone = payment.customers?.phone || '';
    const roomNumber = payment.customers?.rooms?.room_number || '';
    
    if (!phone) continue;

    // Parse rent & EB from notes
    const rentMatch = payment.notes?.match(/Rent: ₹(\d+)/);
    const ebMatch = payment.notes?.match(/EB: ₹(\d+)/);
    const rent = rentMatch ? rentMatch[1] : payment.amount;
    const eb = ebMatch ? ebMatch[1] : '0';

    const message = `Hi ${name},\n\n🏠 *BISMI MEN'S PLAZA*\n📅 ${payment.month} ${payment.year}\n\nUnga rent innum pay aagala. Yen innum pay pannala? 🙏\n\n💰 Rent: ₹${rent}\n⚡ EB: ₹${eb}\n━━━━━━━━━━━━\n📊 *Total Due: ₹${payment.amount}*\n\n💳 UPI: ${upiId}\n📱 Phone: ${paymentPhone}\n\nPay panni, app-la payment screenshot upload pannidunga.\nThank you!\n\n- BISMI MEN'S PLAZA`;

    const cleanPhone = phone.replace(/\D/g, '');
    const waLink = `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(message)}`;
    
    reminders.push({
      name,
      phone: cleanPhone,
      room: roomNumber,
      amount: payment.amount,
      month: payment.month,
      year: payment.year,
      whatsapp_link: waLink,
      message
    });
  }

  res.json({ 
    message: `Found ${reminders.length} pending payment reminders`,
    sent: reminders.length,
    reminders 
  });
}));

// Get pending reminders list (for admin to manually send)
app.get('/api/reminders/pending', asyncHandler(async (req, res) => {
  const { data: pendingPayments } = await supabase
    .from('payments')
    .select('*, customers(name, phone, room_id, rooms(room_number))')
    .eq('status', 'Pending');

  if (!pendingPayments || pendingPayments.length === 0) {
    return res.json([]);
  }

  const reminders = pendingPayments.map(payment => {
    const name = payment.customers?.name || 'Tenant';
    const phone = payment.customers?.phone || '';
    const roomNumber = payment.customers?.rooms?.room_number || '';
    const cleanPhone = phone.replace(/\D/g, '');

    const rentMatch = payment.notes?.match(/Rent: ₹(\d+)/);
    const ebMatch = payment.notes?.match(/EB: ₹(\d+)/);
    const rent = rentMatch ? rentMatch[1] : payment.amount;
    const eb = ebMatch ? ebMatch[1] : '0';

    const message = `Hi ${name},\n\n🏠 *BISMI MEN'S PLAZA*\n📅 ${payment.month} ${payment.year}\n\nUnga rent innum pay aagala. Yen innum pay pannala? 🙏\n\n💰 Rent: ₹${rent}\n⚡ EB: ₹${eb}\n━━━━━━━━━━━━\n📊 *Total Due: ₹${payment.amount}*\n\n💳 UPI: 9894092449@jupiteraxis\n📱 Phone: 9894092449\n\nPay panni, app-la payment screenshot upload pannidunga.\nThank you!`;

    return {
      payment_id: payment.id,
      name,
      phone: cleanPhone,
      room: roomNumber,
      amount: payment.amount,
      month: payment.month,
      year: payment.year,
      whatsapp_link: `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(message)}`
    };
  });

  res.json(reminders);
}));

// ==================== HEALTH CHECK ====================
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Bismi PG Backend API is running!',
    version: '3.0.0',
    database: 'Supabase PostgreSQL',
    timestamp: new Date().toISOString()
  });
});

app.get('/api/health', async (req, res) => {
  try {
    const { data, error } = await supabase.from('settings').select('key').limit(1);
    if (error) throw error;
    res.json({ status: 'healthy', database: 'connected', timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ status: 'unhealthy', database: 'disconnected', error: err.message });
  }
});

// ==================== 404 HANDLER ====================
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found', path: req.path });
});

// ==================== GLOBAL ERROR HANDLER ====================
app.use((err, req, res, next) => {
  console.error('❌ Error:', err.message);

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large. Maximum 4MB allowed.' });
    }
    return res.status(400).json({ error: err.message });
  }

  const status = err.status || 500;
  if (status < 500) return res.status(status).json({ error: err.message });
  res.status(500).json({
    error: process.env.NODE_ENV === 'production' ? 'Something went wrong' : err.message
  });
});

// ==================== START SERVER ====================
// Runs once per server start / serverless cold start; the admin login waits for it.
const adminReady = ensureAdmin().catch(e => console.error('❌ ensureAdmin failed:', e.message));

// Local / VPS: start a server. On Vercel the app is exported and invoked per request (api/index.js).
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n🏠 Bismi PG Management App v3.0`);
    console.log(`📱 Developed by ASVEN Technology`);
    console.log(`🗄️  Database: Supabase PostgreSQL`);
    console.log(`🚀 Server running on http://localhost:${PORT}\n`);
  });
}

module.exports = app;
