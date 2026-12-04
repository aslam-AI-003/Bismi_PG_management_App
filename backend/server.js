// Bismi PG Backend v3.0 - Supabase PostgreSQL + Production Ready
try { require('dotenv').config(); } catch (e) { /* dotenv optional in production */ }
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const auth = require('./auth');
const { signFields, saveFile, savePublicPhoto, removePublicPhoto } = require('./storage');
const rem = require('./reminders');
const { computeSettlement, cleanDeductions } = require('./settlement');
const eb = require('./electricity');
const analytics = require('./analytics');
const audit = require('./audit');
const exporter = require('./exporter');
const billing = require('./billing');
const cc = require('./customerChanges');
const roomPlan = require('./roomPlan');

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
  },
  exposedHeaders: ['Content-Disposition']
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
app.use('/api', audit.auditMiddleware); // records every change: who did what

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

// Add room_number and bed_number to customer rows with plain lookups.
// customers and beds reference each other (customers.bed_id and beds.customer_id), so a PostgREST
// embed like "beds(bed_number)" is ambiguous and fails. Two small queries avoid that.
async function attachRoomBed(rows) {
  const list = (Array.isArray(rows) ? rows : [rows]).filter(Boolean);
  const ids = (key) => [...new Set(list.map(c => c[key]).filter(Boolean))];
  const roomIds = ids('room_id'), bedIds = ids('bed_id');
  const [roomRes, bedRes] = await Promise.all([
    roomIds.length ? supabase.from('rooms').select('id, room_number').in('id', roomIds) : { data: [] },
    bedIds.length ? supabase.from('beds').select('id, bed_number').in('id', bedIds) : { data: [] }
  ]);
  if (roomRes.error) throw roomRes.error;
  if (bedRes.error) throw bedRes.error;
  const roomName = Object.fromEntries((roomRes.data || []).map(r => [r.id, r.room_number]));
  const bedName = Object.fromEntries((bedRes.data || []).map(b => [b.id, b.bed_number]));
  list.forEach(c => { c.room_number = roomName[c.room_id] ?? null; c.bed_number = bedName[c.bed_id] ?? null; });
  return rows;
}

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

// Charts (last 6 months) and the list of tenants who are past their due date
app.get('/api/dashboard/analytics', asyncHandler(async (req, res) => {
  const today = rem.istToday();
  const settings = await loadSettings();
  const cfg = rem.readConfig(settings);
  const months = analytics.lastMonths(today, 6);

  const [{ data: beds }, { data: paid }, { data: expenses }, { data: customers }, { data: pending }] = await Promise.all([
    supabase.from('beds').select('id'),
    supabase.from('payments').select('month, year, amount').eq('status', 'Paid').gte('year', months[0].year),
    supabase.from('expenses').select('expense_date, amount').gte('expense_date', months[0].start),
    supabase.from('customers').select('check_in_date, check_out_date'),
    supabase.from('payments').select('*, customers(name, phone, status, rooms(room_number))').eq('status', 'Pending').not('published_at', 'is', null)
  ]);

  const trend = analytics.buildTrend({
    months, paidPayments: paid || [], expenses: expenses || [], customers: customers || [],
    totalBeds: (beds || []).length, todayISO: today.iso
  });

  const upi = settings.upi_id || '';
  const hostel = settings.hostel_name || "BISMI MEN'S PLAZA";
  const defaulters = analytics.buildDefaulters({ pendingPayments: pending || [], todayISO: today.iso, dueDay: cfg.dueDay })
    .map(d => {
      const phone = auth.digitsOnly(d.phone).slice(-10);
      const message = `Hi ${d.name},\n\n🏠 *${hostel}*\n\nUnga pending rent ₹${d.total_due} (${d.months.join(', ')}) innum pay aagala. Yen innum pay pannala? 🙏\n\n💳 UPI: ${upi}${rem.bankLine(settings, d.total_due)}\n\nPay panni, app-la payment screenshot upload pannidunga.\nThank you!`;
      return { ...d, phone, whatsapp_link: phone ? `https://wa.me/91${phone}?text=${encodeURIComponent(message)}` : null };
    });

  res.json({
    trend, defaulters,
    total_overdue: defaulters.reduce((s, d) => s + d.total_due, 0)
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
    .select('*')
    .eq('room_id', req.params.id);

  // Look up tenant names separately (beds <-> customers reference each other, so embedding is ambiguous)
  const tenantIds = [...new Set((beds || []).map(b => b.customer_id).filter(Boolean))];
  const { data: tenants } = tenantIds.length
    ? await supabase.from('customers').select('id, name, phone').in('id', tenantIds)
    : { data: [] };
  const tenantById = Object.fromEntries((tenants || []).map(t => [t.id, t]));

  const bedsFormatted = (beds || []).map(b => ({
    ...b,
    customer_name: tenantById[b.customer_id]?.name || null,
    customer_phone: tenantById[b.customer_id]?.phone || null
  }));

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

// ==================== ROOM EDIT, BEDS, MOVE TENANT ====================
const ROOM_TYPES = ['AC', 'Non-AC', 'Semi-AC'];
const ROOM_STATUSES = ['Available', 'Under Maintenance'];

async function loadRoomContext(roomId) {
  const { data: room } = await supabase.from('rooms').select('*').eq('id', roomId).maybeSingle();
  if (!room) return {};
  const { data: beds } = await supabase.from('beds').select('*').eq('room_id', roomId).order('id');
  const { data: tenants } = await supabase.from('customers').select('id, name, phone, monthly_rent, bed_id').eq('room_id', roomId).eq('status', 'Active').order('name');
  return { room, beds: beds || [], tenants: tenants || [] };
}

// Works out everything an edit would do, without writing anything. Used for the preview and again when saving.
function buildRoomPlan({ room, beds, tenants }, input) {
  const errors = [];
  const roomNumber = input.room_number !== undefined ? String(input.room_number).trim() : room.room_number;
  if (!roomNumber || roomNumber.length > 40) errors.push('Room name is required (up to 40 characters)');

  const next = {
    room_number: roomNumber,
    floor: input.floor !== undefined ? Number(input.floor) : room.floor,
    room_type: input.room_type !== undefined ? input.room_type : room.room_type,
    rent_per_bed: input.rent_per_bed !== undefined ? Number(input.rent_per_bed) : Number(room.rent_per_bed) || 0,
    status: input.status !== undefined ? input.status : room.status,
    maintenance_note: input.maintenance_note !== undefined ? String(input.maintenance_note).slice(0, 300) : room.maintenance_note
  };
  if (!Number.isInteger(next.floor) || next.floor < 0 || next.floor > 50) errors.push('Floor must be a whole number');
  if (!ROOM_TYPES.includes(next.room_type)) errors.push('Room type must be AC, Non-AC or Semi-AC');
  if (!Number.isFinite(next.rent_per_bed) || next.rent_per_bed < 0 || next.rent_per_bed > 1000000) errors.push('Rent must be a valid amount');
  if (!ROOM_STATUSES.includes(next.status)) errors.push('Status must be Available or Under Maintenance');

  const renames = roomPlan.planRenames({ oldRoom: room.room_number, newRoom: next.room_number, beds });
  const renamed = new Map(renames.map(r => [r.id, r.to]));
  const afterRename = beds.map(b => ({ ...b, bed_number: renamed.get(b.id) || b.bed_number }));
  const target = input.beds !== undefined ? Number(input.beds) : beds.length;
  const bedsPlan = roomPlan.planBeds({ roomNumber: next.room_number, beds: afterRename, target });
  if (!bedsPlan.ok && bedsPlan.error && !bedsPlan.blockers.length) errors.push(bedsPlan.error);

  const tenantByBed = Object.fromEntries(tenants.filter(t => t.bed_id).map(t => [t.bed_id, t]));
  const blockers = (bedsPlan.blockers || []).map(b => ({
    bed_id: b.id, bed_number: b.bed_number, tenant: tenantByBed[b.id] ? { id: tenantByBed[b.id].id, name: tenantByBed[b.id].name, phone: tenantByBed[b.id].phone } : null
  }));

  const rentChanged = Number(room.rent_per_bed || 0) !== next.rent_per_bed;
  const rent = rentChanged
    ? { from: Number(room.rent_per_bed || 0), to: next.rent_per_bed, tenants: roomPlan.rentCandidates({ tenants, oldRent: room.rent_per_bed || 0, newRent: next.rent_per_bed }) }
    : null;

  const changes = [];
  if (next.room_number !== room.room_number) changes.push(`name ${room.room_number} → ${next.room_number}`);
  if (next.floor !== room.floor) changes.push(`floor ${room.floor} → ${next.floor}`);
  if (next.room_type !== room.room_type) changes.push(`type ${room.room_type} → ${next.room_type}`);
  if (next.status !== room.status) changes.push(`status ${room.status} → ${next.status}`);
  if ((next.maintenance_note || '') !== (room.maintenance_note || '')) changes.push('note changed');
  if (target !== beds.length && bedsPlan.ok) changes.push(`beds ${beds.length} → ${target}`);

  return { next, target, errors, renames, bedsPlan, blockers, rent, changes };
}

// Preview only: nothing is written
app.post('/api/rooms/:id/plan', asyncHandler(async (req, res) => {
  const ctx = await loadRoomContext(req.params.id);
  if (!ctx.room) return res.status(404).json({ error: 'Room not found' });
  const plan = buildRoomPlan(ctx, req.body || {});
  const { data: dup } = await supabase.from('rooms').select('id').eq('room_number', plan.next.room_number).neq('id', ctx.room.id).limit(1);
  if (dup && dup.length) plan.errors.push(`Another room is already named "${plan.next.room_number}"`);
  res.json({
    ok: plan.errors.length === 0 && plan.blockers.length === 0,
    errors: plan.errors, changes: plan.changes,
    beds: { from: ctx.beds.length, to: plan.target, add: plan.bedsPlan.add, remove: plan.bedsPlan.remove.map(id => ctx.beds.find(b => b.id === id)?.bed_number) },
    renames: plan.renames, blockers: plan.blockers, rent: plan.rent
  });
}));

app.put('/api/rooms/:id', asyncHandler(async (req, res) => {
  const ctx = await loadRoomContext(req.params.id);
  if (!ctx.room) return res.status(404).json({ error: 'Room not found' });
  const { room, beds } = ctx;
  const plan = buildRoomPlan(ctx, req.body || {});
  if (plan.errors.length) return res.status(400).json({ error: plan.errors[0], errors: plan.errors });
  if (plan.blockers.length) {
    return res.status(409).json({ error: plan.bedsPlan.error, blockers: plan.blockers });
  }
  const { data: dup } = await supabase.from('rooms').select('id').eq('room_number', plan.next.room_number).neq('id', room.id).limit(1);
  if (dup && dup.length) return res.status(400).json({ error: 'Room number already exists' });

  // 1. remove vacant beds (the guard means a bed that got occupied meanwhile is never deleted)
  if (plan.bedsPlan.remove.length) {
    const { data: gone, error } = await supabase.from('beds').delete().in('id', plan.bedsPlan.remove).eq('status', 'Vacant').select('id');
    if (error) throw error;
    if ((gone || []).length !== plan.bedsPlan.remove.length) {
      return res.status(409).json({ error: 'A bed was taken while you were editing. Refresh and try again.' });
    }
  }
  // 2. add beds
  if (plan.bedsPlan.add.length) {
    const { error } = await supabase.from('beds').insert(plan.bedsPlan.add.map(name => ({ room_id: room.id, bed_number: name, status: 'Vacant' })));
    if (error) throw error;
  }
  // 3. rename beds that follow the room name
  for (const r of plan.renames) {
    const { error } = await supabase.from('beds').update({ bed_number: r.to }).eq('id', r.id);
    if (error) throw error;
  }
  // 4. the room itself (sharing always equals the number of beds)
  const { error: roomErr } = await supabase.from('rooms').update({
    ...plan.next, total_beds: plan.target, sharing_type: plan.target
  }).eq('id', room.id);
  if (roomErr) {
    if (roomErr.code === '23505') return res.status(400).json({ error: 'Room number already exists' });
    throw roomErr;
  }
  // 5. rent for the tenants the owner ticked (only tenants of this room)
  let rentApplied = 0;
  if (plan.rent && Array.isArray(req.body.apply_rent_to) && req.body.apply_rent_to.length) {
    const allowed = new Set(ctx.tenants.map(t => t.id));
    const ids = req.body.apply_rent_to.map(Number).filter(id => allowed.has(id));
    if (ids.length) {
      const { error } = await supabase.from('customers').update({ monthly_rent: plan.next.rent_per_bed }).in('id', ids).eq('status', 'Active');
      if (error) throw error;
      rentApplied = ids.length;
    }
  }

  const parts = [...plan.changes];
  if (plan.bedsPlan.add.length) parts.push(`added ${plan.bedsPlan.add.join(', ')}`);
  if (plan.bedsPlan.remove.length) parts.push(`removed ${plan.bedsPlan.remove.length} empty bed(s)`);
  if (plan.rent) parts.push(`rent ₹${plan.rent.from} → ₹${plan.rent.to}${rentApplied ? `, applied to ${rentApplied} tenant(s)` : ', new tenants only'}`);
  req.auditAction = `Edited room ${room.room_number}: ${parts.join('; ') || 'no changes'}`;
  req.auditDetails = { changes: plan.changes, bedsAdded: plan.bedsPlan.add, bedsRemoved: plan.bedsPlan.remove.length, rentTenantsUpdated: rentApplied };
  res.json({ message: 'Room updated successfully', rent_applied: rentApplied });
}));

// A room can only be deleted when nobody lives in it
app.delete('/api/rooms/:id', asyncHandler(async (req, res) => {
  const ctx = await loadRoomContext(req.params.id);
  if (!ctx.room) return res.status(404).json({ error: 'Room not found' });
  const bedName = Object.fromEntries(ctx.beds.map(b => [b.id, b.bed_number]));
  if (ctx.tenants.length > 0) {
    return res.status(409).json({
      error: `${ctx.tenants.length} tenant(s) live in this room. Move or check them out first.`,
      tenants: ctx.tenants.map(t => ({ id: t.id, name: t.name, phone: t.phone, bed_number: bedName[t.bed_id] || null }))
    });
  }
  // Old (checked-out) tenant records must not keep pointing at a deleted room
  await supabase.from('customers').update({ room_id: null, bed_id: null }).eq('room_id', ctx.room.id).neq('status', 'Active');
  const { error: bedErr } = await supabase.from('beds').delete().eq('room_id', ctx.room.id);
  if (bedErr) throw bedErr;
  const { error } = await supabase.from('rooms').delete().eq('id', ctx.room.id);
  if (error) throw error;
  req.auditAction = `Deleted room ${ctx.room.room_number} (${ctx.beds.length} empty beds)`;
  res.json({ message: 'Room deleted successfully' });
}));

// Rename one bed
app.put('/api/beds/:id', asyncHandler(async (req, res) => {
  const name = String(req.body?.bed_number || '').trim();
  if (!name || name.length > 40) return res.status(400).json({ error: 'Bed name is required (up to 40 characters)' });
  const { data: bed } = await supabase.from('beds').select('*').eq('id', req.params.id).maybeSingle();
  if (!bed) return res.status(404).json({ error: 'Bed not found' });
  const { data: dup } = await supabase.from('beds').select('id').eq('room_id', bed.room_id).eq('bed_number', name).neq('id', bed.id).limit(1);
  if (dup && dup.length) return res.status(400).json({ error: 'Another bed in this room already has that name' });
  const { error } = await supabase.from('beds').update({ bed_number: name }).eq('id', bed.id);
  if (error) throw error;
  req.auditAction = `Renamed bed "${bed.bed_number}" to "${name}"`;
  res.json({ message: 'Bed renamed' });
}));

// Remove one empty bed (the room then has one bed less)
app.delete('/api/beds/:id', asyncHandler(async (req, res) => {
  const { data: bed } = await supabase.from('beds').select('*').eq('id', req.params.id).maybeSingle();
  if (!bed) return res.status(404).json({ error: 'Bed not found' });
  if (bed.status === 'Occupied' || bed.customer_id) return res.status(409).json({ error: 'A tenant is in this bed. Move the tenant first.' });
  const { data: all } = await supabase.from('beds').select('id').eq('room_id', bed.room_id);
  if ((all || []).length <= roomPlan.MIN_BEDS) return res.status(400).json({ error: 'A room needs at least 1 bed. Delete the room instead.' });
  const { data: gone, error } = await supabase.from('beds').delete().eq('id', bed.id).eq('status', 'Vacant').select('id');
  if (error) throw error;
  if (!gone || gone.length === 0) return res.status(409).json({ error: 'The bed was taken meanwhile. Refresh and try again.' });
  const count = (all || []).length - 1;
  await supabase.from('rooms').update({ total_beds: count, sharing_type: count }).eq('id', bed.room_id);
  req.auditAction = `Removed empty bed "${bed.bed_number}"`;
  res.json({ message: 'Bed removed' });
}));

// Move an active tenant to another empty bed (same room or a different room)
app.post('/api/customers/:id/move', asyncHandler(async (req, res) => {
  const { data: customer } = await supabase.from('customers').select('*').eq('id', req.params.id).maybeSingle();
  if (!customer) return res.status(404).json({ error: 'Tenant not found' });
  if (customer.status !== 'Active') return res.status(400).json({ error: 'Only active tenants can be moved' });

  const bedId = Number(req.body?.bed_id);
  if (!Number.isInteger(bedId)) return res.status(400).json({ error: 'Choose the new bed' });
  if (customer.bed_id === bedId) return res.status(400).json({ error: 'The tenant is already in this bed' });

  const { data: newBed } = await supabase.from('beds').select('*').eq('id', bedId).maybeSingle();
  if (!newBed) return res.status(404).json({ error: 'Bed not found' });
  const { data: newRoom } = await supabase.from('rooms').select('*').eq('id', newBed.room_id).maybeSingle();
  if (!newRoom) return res.status(404).json({ error: 'Room not found' });
  if (newRoom.status === 'Under Maintenance') return res.status(409).json({ error: `${newRoom.room_number} is under maintenance` });

  const { data: oldBed } = customer.bed_id ? await supabase.from('beds').select('*').eq('id', customer.bed_id).maybeSingle() : { data: null };
  const { data: oldRoom } = customer.room_id ? await supabase.from('rooms').select('*').eq('id', customer.room_id).maybeSingle() : { data: null };

  // Take the new bed first. If someone else got it meanwhile this changes nothing.
  const { data: claimed, error: claimErr } = await supabase.from('beds')
    .update({ status: 'Occupied', customer_id: customer.id }).eq('id', bedId).eq('status', 'Vacant').select('id');
  if (claimErr) throw claimErr;
  if (!claimed || claimed.length === 0) return res.status(409).json({ error: 'That bed is not empty any more. Refresh and choose another.' });

  const update = { room_id: newBed.room_id, bed_id: bedId };
  const useRoomRent = !!req.body?.use_room_rent && Number(newRoom.rent_per_bed) > 0;
  if (useRoomRent) update.monthly_rent = newRoom.rent_per_bed;
  const { error: updErr } = await supabase.from('customers').update(update).eq('id', customer.id);
  if (updErr) {
    await supabase.from('beds').update({ status: 'Vacant', customer_id: null }).eq('id', bedId);   // undo the claim
    throw updErr;
  }
  if (oldBed) await supabase.from('beds').update({ status: 'Vacant', customer_id: null }).eq('id', oldBed.id).eq('customer_id', customer.id);
  try { if (oldRoom) await supabase.rpc('decrement_occupied_beds', { room_id_param: oldRoom.id }); await supabase.rpc('increment_occupied_beds', { room_id_param: newRoom.id }); } catch (e) { /* counters are optional */ }

  req.auditAction = `Moved ${customer.name}: ${oldRoom?.room_number || '-'} / ${oldBed?.bed_number || '-'} → ${newRoom.room_number} / ${newBed.bed_number}` +
    (useRoomRent ? `; rent ₹${customer.monthly_rent || 0} → ₹${newRoom.rent_per_bed}` : '');
  res.json({ message: 'Tenant moved', room_number: newRoom.room_number, bed_number: newBed.bed_number, rent: update.monthly_rent ?? customer.monthly_rent });
}));



// ==================== ROOM PHOTOS + PUBLIC ROOMS PAGE ====================
const MAX_ROOM_PHOTOS = 6;

app.post('/api/rooms/:id/photos', upload.single('photo'), asyncHandler(async (req, res) => {
  if (!req.file || !req.file.mimetype.startsWith('image/')) return res.status(400).json({ error: 'Please choose an image' });
  const { data: room } = await supabase.from('rooms').select('id, photos').eq('id', req.params.id).maybeSingle();
  if (!room) return res.status(404).json({ error: 'Room not found' });
  const photos = Array.isArray(room.photos) ? room.photos : [];
  if (photos.length >= MAX_ROOM_PHOTOS) return res.status(400).json({ error: `Maximum ${MAX_ROOM_PHOTOS} photos per room` });

  const url = await savePublicPhoto(`rooms/${room.id}`, req.file);
  const { error } = await supabase.from('rooms').update({ photos: [...photos, url] }).eq('id', room.id);
  if (error) throw error;
  res.json({ photos: [...photos, url] });
}));

app.post('/api/rooms/:id/photos/remove', asyncHandler(async (req, res) => {
  const { data: room } = await supabase.from('rooms').select('id, photos').eq('id', req.params.id).maybeSingle();
  if (!room) return res.status(404).json({ error: 'Room not found' });
  const photos = Array.isArray(room.photos) ? room.photos : [];
  if (!photos.includes(req.body?.url)) return res.status(404).json({ error: 'Photo not found' });

  const left = photos.filter(u => u !== req.body.url);
  const { error } = await supabase.from('rooms').update({ photos: left }).eq('id', room.id);
  if (error) throw error;
  await removePublicPhoto(req.body.url).catch(() => {});
  res.json({ photos: left });
}));

// Public (no login): rooms that have a free bed. No tenant information is returned.
app.get('/api/public/rooms', asyncHandler(async (req, res) => {
  const settings = await loadSettings();
  const { data: rooms, error } = await supabase.from('rooms')
    .select('id, room_number, floor, room_type, sharing_type, total_beds, rent_per_bed, status, photos').order('room_number');
  if (error) throw error;
  const { data: beds } = await supabase.from('beds').select('room_id, status');

  const vacantByRoom = {};
  (beds || []).forEach(b => { if (b.status === 'Vacant') vacantByRoom[b.room_id] = (vacantByRoom[b.room_id] || 0) + 1; });

  const available = (rooms || [])
    .filter(r => r.status !== 'Under Maintenance' && (vacantByRoom[r.id] || 0) > 0)
    .map(r => ({
      id: r.id, room_number: r.room_number, floor: r.floor, room_type: r.room_type, sharing_type: r.sharing_type,
      rent_per_bed: r.rent_per_bed, total_beds: r.total_beds, vacant_beds: vacantByRoom[r.id],
      photos: Array.isArray(r.photos) ? r.photos : []
    }));

  res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.json({
    hostel: {
      name: settings.hostel_name || "BISMI MEN'S PLAZA",
      phone: auth.digitsOnly(settings.owner_phone || settings.payment_phone || '').slice(-10),
      address: settings.hostel_address || ''
    },
    rooms: available
  });
}));

// ==================== CUSTOMERS ====================
// Mark the customer as vacated, free their bed and update the room count.
async function freeBedAndVacate(customer, checkOutDate) {
  if (customer && customer.bed_id) {
    await supabase.from('beds').update({ status: 'Vacant', customer_id: null }).eq('id', customer.bed_id);
    try { await supabase.rpc('decrement_occupied_beds', { room_id_param: customer.room_id }); } catch (e) { /* function may not exist */ }
  }
  await supabase.from('customers')
    .update({ status: 'Vacated', check_out_date: checkOutDate, bed_id: null, room_id: null })
    .eq('id', customer.id);
}

app.get('/api/customers', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  const customers = data;
  await attachRoomBed(customers);
  await publicCustomers(customers);
  res.json(customers);
}));

app.get('/api/customers/:id', asyncHandler(async (req, res) => {
  const { data: customer, error } = await supabase
    .from('customers')
    .select('*')
    .eq('id', req.params.id)
    .single();
  if (error) throw error;
  await attachRoomBed(customer);

  const { data: payments } = await supabase
    .from('payments')
    .select('*')
    .eq('customer_id', req.params.id)
    .order('created_at', { ascending: false });

  await signFields(payments || [], ['proof_url']);
  const result = {
    ...customer,
    payments: payments || []
  };
  await publicCustomers(result);
  res.json(result);
}));

app.post('/api/customers', asyncHandler(async (req, res) => {
  const body = req.body || {};
  const { email, emergency_contact, emergency_name, aadhaar_number, address, room_id, bed_id, check_in_date, security_deposit, monthly_rent, notes } = body;
  const name = String(body.name || '').trim();
  const phone = String(body.phone || '').trim();
  if (!name) return res.status(400).json({ error: 'Name is required' });
  if (cc.phoneKey(phone).length < 10) return res.status(400).json({ error: 'Enter a 10 digit phone number' });

  // The phone number is the tenant's login. Two active tenants must never share it (this also stops a double tap)
  const { data: active } = await supabase.from('customers').select('id, name, phone').eq('status', 'Active');
  const clash = cc.findPhoneConflict(active || [], phone);
  if (clash) return res.status(409).json({ error: `This phone number is already used by ${clash.name}.` });

  if (bed_id) {
    const { data: bed } = await supabase.from('beds').select('id, status').eq('id', bed_id).maybeSingle();
    if (!bed || bed.status !== 'Vacant') return res.status(409).json({ error: 'This bed is already taken. Refresh the page and choose another bed.' });
  }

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
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'This phone number is already used by another active tenant.' });
    throw error;
  }

  // Update bed status
  if (bed_id) {
    await supabase.from('beds').update({ status: 'Occupied', customer_id: customer.id }).eq('id', bed_id);
    try { await supabase.rpc('increment_occupied_beds', { room_id_param: room_id }); } catch(e) {}
  }

  res.json({ id: customer.id, message: 'Customer added successfully' });
}));

const TENANT_EDITABLE = ['name', 'phone', 'email', 'emergency_contact', 'emergency_name', 'address'];
const ADMIN_EDITABLE = [...TENANT_EDITABLE, 'aadhaar_number', 'room_id', 'bed_id', 'monthly_rent', 'security_deposit', 'notes', 'status'];

app.put('/api/customers/:id', asyncHandler(async (req, res) => {
  auth.assertSelfOrAdmin(req, req.params.id);
  const { data: before } = await supabase.from('customers').select('*').eq('id', req.params.id).maybeSingle();
  if (!before) return res.status(404).json({ error: 'Tenant not found' });

  const body = req.body || {};
  const isTenant = req.user.role === 'tenant';

  // Admin quick check-out (the Check Out screen uses /checkout for the full settlement)
  if (!isTenant && body.status === 'Vacated') {
    await freeBedAndVacate(before, rem.istToday().iso);
    return res.json({ message: 'Customer updated successfully' });
  }

  // Tenants may only edit their own contact details
  const wanted = {};
  for (const k of (isTenant ? TENANT_EDITABLE : ADMIN_EDITABLE)) {
    if (body[k] !== undefined) wanted[k] = typeof body[k] === 'string' ? body[k].trim() : body[k];
  }
  if ('name' in wanted && !wanted.name) return res.status(400).json({ error: 'Name cannot be empty' });
  if ('phone' in wanted && cc.phoneKey(wanted.phone).length < 10) return res.status(400).json({ error: 'Enter a 10 digit phone number' });

  // Only what really changed is written. Fields the form sent with the same value are left alone.
  const changes = cc.diffCustomer(before, wanted);
  const toWrite = Object.fromEntries(changes.map(c => [c.field, wanted[c.field]]));

  // Phone is the login: never let two active tenants share it
  const staysActive = (toWrite.status ?? before.status) === 'Active';
  if (staysActive && ('phone' in toWrite || toWrite.status === 'Active')) {
    const { data: active } = await supabase.from('customers').select('id, name, phone').eq('status', 'Active');
    const clash = cc.findPhoneConflict(active || [], toWrite.phone ?? before.phone, before.id);
    if (clash) return res.status(409).json({ error: `This phone number is already used by ${clash.name}.` });
  }

  if (Object.keys(toWrite).length > 0) {
    const { error } = await supabase.from('customers').update(toWrite).eq('id', before.id);
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'This phone number is already used by another active tenant.' });
      throw error;
    }
  }

  // Recorded in the Activity Log and the tenant's "Recent changes"
  req.auditAction = cc.describeChanges(req.user.role, before.id, changes);
  req.auditDetails = cc.changeDetails(changes);
  res.json({ message: isTenant ? 'Profile updated successfully' : 'Customer updated successfully', changed: changes.map(c => c.field) });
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

// ==================== CHECKOUT SETTLEMENT ====================
const isoDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(Date.parse(v));

// What the tenant owes / is owed before checkout
app.get('/api/customers/:id/checkout-preview', asyncHandler(async (req, res) => {
  const { data: customer } = await supabase.from('customers')
    .select('id, name, phone, status, security_deposit, monthly_rent, check_in_date, room_id, bed_id')
    .eq('id', req.params.id).maybeSingle();
  if (!customer) return res.status(404).json({ error: 'Tenant not found' });
  await attachRoomBed(customer);

  const { data: unpaid } = await supabase.from('payments').select('id, month, year, amount, status, payment_type')
    .eq('customer_id', customer.id).in('status', ['Pending', 'Under Review']);
  const bills = (unpaid || []).filter(p => p.status === 'Pending');
  const underReview = (unpaid || []).filter(p => p.status === 'Under Review');

  const calc = computeSettlement({ deposit: customer.security_deposit, bills, deductions: [] });
  res.json({
    customer: { id: customer.id, name: customer.name, status: customer.status, room_number: customer.room_number, bed_number: customer.bed_number, check_in_date: customer.check_in_date, monthly_rent: customer.monthly_rent },
    deposit: calc.deposit_held, bills, under_review_count: underReview.length, dues_total: calc.dues_total
  });
}));

app.post('/api/customers/:id/checkout', asyncHandler(async (req, res) => {
  const deductions = cleanDeductions(req.body?.deductions);
  const checkOutDate = req.body?.check_out_date ? String(req.body.check_out_date) : rem.istToday().iso;
  if (!isoDate(checkOutDate)) return res.status(400).json({ error: 'Invalid check-out date' });

  const { data: customer } = await supabase.from('customers')
    .select('*').eq('id', req.params.id).maybeSingle();
  if (!customer) return res.status(404).json({ error: 'Tenant not found' });
  await attachRoomBed(customer);
  if (customer.status !== 'Active') return res.status(400).json({ error: 'Tenant is already checked out' });

  const { data: unpaid } = await supabase.from('payments').select('*')
    .eq('customer_id', customer.id).in('status', ['Pending', 'Under Review']);
  if ((unpaid || []).some(p => p.status === 'Under Review')) {
    return res.status(400).json({ error: 'A payment screenshot is waiting for review. Mark it Paid or Unpaid first.' });
  }
  const bills = unpaid || [];
  const calc = computeSettlement({ deposit: customer.security_deposit, bills, deductions });

  // Claim the checkout first so a double tap cannot settle twice
  const { data: claimed, error: claimErr } = await supabase.from('customers')
    .update({ status: 'Vacated', check_out_date: checkOutDate }).eq('id', customer.id).eq('status', 'Active').select('id');
  if (claimErr) throw claimErr;
  if (!claimed || claimed.length === 0) return res.status(409).json({ error: 'Tenant is already checked out' });

  // Apply the deposit to dues, oldest bill first
  const today = rem.istToday().iso;
  const note = 'Adjusted from security deposit at checkout';
  for (const id of calc.fully_covered_bill_ids) {
    await supabase.from('payments').update({ status: 'Paid', payment_method: 'Deposit Adjustment', payment_date: today, notes: note }).eq('id', id);
  }
  if (calc.partial) {
    const bill = bills.find(b => b.id === calc.partial.id);
    await supabase.from('payments').update({ amount: calc.partial.left }).eq('id', bill.id);
    await supabase.from('payments').insert({
      customer_id: customer.id, amount: calc.partial.covered, payment_type: bill.payment_type || 'Rent',
      payment_method: 'Deposit Adjustment', payment_date: today, month: bill.month, year: bill.year,
      status: 'Paid', invoice_number: `INV-${Date.now()}-${customer.id}`, notes: note
    });
  }

  const roomLabel = [customer.room_number, customer.bed_number].filter(Boolean).join(' / ');
  const { data: settlement, error } = await supabase.from('settlements').insert({
    customer_id: customer.id,
    receipt_number: `SET-${checkOutDate.replace(/-/g, '')}-${customer.id}`,
    tenant_name: customer.name, room_label: roomLabel,
    check_in_date: customer.check_in_date, check_out_date: checkOutDate, monthly_rent: customer.monthly_rent || 0,
    deposit_held: calc.deposit_held, dues_total: calc.dues_total, dues_adjusted: calc.dues_adjusted,
    deductions, deductions_total: calc.deductions_total,
    refund_amount: calc.refund_amount, balance_due: calc.balance_due,
    refund_method: req.body?.refund_method || null,
    refund_status: calc.refund_amount > 0 ? 'Pending' : 'None',
    notes: req.body?.notes ? String(req.body.notes).slice(0, 500) : null
  }).select().single();
  if (error) throw error;

  await freeBedAndVacate(customer, checkOutDate);
  res.json({ message: 'Checkout completed', settlement });
}));

app.get('/api/customers/:id/settlement', asyncHandler(async (req, res) => {
  const { data } = await supabase.from('settlements').select('*').eq('customer_id', req.params.id).maybeSingle();
  if (!data) return res.status(404).json({ error: 'No settlement found' });
  res.json(data);
}));

// Admin gave the refund to the tenant
app.post('/api/settlements/:id/refund', asyncHandler(async (req, res) => {
  const refundedOn = req.body?.refunded_on || rem.istToday().iso;
  if (!isoDate(refundedOn)) return res.status(400).json({ error: 'Invalid date' });
  const update = { refund_status: 'Refunded', refunded_on: refundedOn };
  if (req.body?.refund_method) update.refund_method = String(req.body.refund_method).slice(0, 50);
  const { data, error } = await supabase.from('settlements').update(update).eq('id', req.params.id).select().maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ error: 'Settlement not found' });
  res.json(data);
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

  // Unpaid bills need a due date so reminders work
  let finalDueDate = due_date || null;
  const monthIndex = rem.MONTH_NAMES.indexOf(month);
  if (!finalDueDate && (status || 'Paid') !== 'Paid' && monthIndex >= 0 && year) {
    const cfg = rem.readConfig(await loadSettings());
    finalDueDate = rem.dueDateFor(Number(year), monthIndex, cfg.dueDay);
  }
  
  const { data, error } = await supabase
    .from('payments')
    .insert({
      customer_id, amount, payment_type: payment_type || 'Rent',
      payment_method: payment_method || 'Cash', payment_date, due_date: finalDueDate,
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
const MONTH_NAMES = rem.MONTH_NAMES;

// Tenant: attach a screenshot to a bill. With no payment_id, uses this month's unpaid bill, or creates one.
app.post('/api/payments/proof', upload.single('proof'), asyncHandler(async (req, res) => {
  if (req.user.role !== 'tenant') return res.status(403).json({ error: 'Only tenants can submit payment proof' });
  if (!req.file) return res.status(400).json({ error: 'Please attach the payment screenshot' });

  const { data: customer } = await supabase.from('customers').select('id, monthly_rent').eq('id', req.user.id).maybeSingle();
  if (!customer) return res.status(404).json({ error: 'Tenant not found' });

  const { month, year } = rem.istToday();

    // One payment covers all of the tenant's open bills (rent + EB, or an older month), so the same screenshot goes on each
  let targets = [];
  if (req.body.payment_id) {
    const { data } = await supabase.from('payments').select('*').eq('id', req.body.payment_id).eq('customer_id', customer.id).maybeSingle();
    if (!data) return res.status(404).json({ error: 'Bill not found' });
    if (data.status === 'Paid') return res.status(400).json({ error: 'This bill is already paid' });
    targets = [data];
  } else {
    const { data: open } = await supabase.from('payments').select('*')
      .eq('customer_id', customer.id).in('status', ['Pending', 'Under Review']).not('published_at', 'is', null).order('id');
    const pending = (open || []).filter(p => p.status === 'Pending');
    targets = pending.length ? pending : (open || []);   // only Under Review left: replace the screenshot
  }


  const path = await saveFile(`payment-proofs/${customer.id}`, req.file);
  const proofFields = { proof_url: path, proof_uploaded_at: new Date().toISOString(), status: 'Under Review', payment_method: 'UPI' };
  // Optional bank / UPI reference number (UTR) typed by the tenant, so the owner can match it with the bank statement
  const ref = String(req.body.payment_ref || '').trim().replace(/[^A-Za-z0-9 \-_/]/g, '').slice(0, 40);

      if (targets.length > 0) {
    let { error } = await supabase.from('payments').update(ref ? { ...proofFields, payment_ref: ref } : proofFields).in('id', targets.map(p => p.id));
    if (error && ref && error.code === '42703') {       // migration 012 not run yet: save the screenshot without the reference
      ({ error } = await supabase.from('payments').update(proofFields).in('id', targets.map(p => p.id)));
    }
    if (error) throw error;
    return res.json({ id: targets[0].id, bills: targets.length, message: 'Screenshot submitted. Waiting for admin confirmation.' });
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

    const { data: payment } = await supabase.from('payments').select('id, customer_id, proof_url').eq('id', req.params.id).maybeSingle();
  if (!payment) return res.status(404).json({ error: 'Payment not found' });

  // A tenant's single screenshot can sit on several bills (rent + EB). Confirm or reject them together.
  const ids = [payment.id];
  if (payment.proof_url) {
    const { data: same } = await supabase.from('payments').select('id')
      .eq('customer_id', payment.customer_id).eq('proof_url', payment.proof_url).eq('status', 'Under Review');
    (same || []).forEach(p => { if (!ids.includes(p.id)) ids.push(p.id); });
  }
  const { error } = await supabase.from('payments').update(update).in('id', ids);
  if (error) throw error;
  res.json({ message: action === 'paid' ? 'Marked as Paid' : 'Marked as Unpaid', bills: ids.length });
}));

// Bills created by the manual form use 'Rent + EB'; the generator uses 'Rent'. Either counts as this month's rent.
const RENT_TYPES = ['Rent', 'Rent + EB'];

async function loadSettings() {
  const { data } = await supabase.from('settings').select('key, value');
  const settings = {};
  (data || []).forEach(r => { settings[r.key] = r.value; });
  return settings;
}

// Create a Pending rent bill for every active tenant that has none for this month. Safe to run repeatedly.
async function generateRent(month, year) {
  const monthIndex = MONTH_NAMES.indexOf(month);
  if (monthIndex < 0) throw Object.assign(new Error('Invalid month'), { status: 400 });
  const cfg = rem.readConfig(await loadSettings());
  const due_date = rem.dueDateFor(year, monthIndex, cfg.dueDay);

  const { data: activeCustomers } = await supabase.from('customers').select('id, monthly_rent').eq('status', 'Active').gt('monthly_rent', 0);
  const { data: existing } = await supabase.from('payments').select('customer_id').eq('month', month).eq('year', year).in('payment_type', RENT_TYPES);
  const haveBill = new Set((existing || []).map(p => p.customer_id));

  const rows = (activeCustomers || []).filter(c => !haveBill.has(c.id)).map(c => ({
    customer_id: c.id, amount: c.monthly_rent, payment_type: 'Rent', month, year,
    status: 'Pending', invoice_number: `INV-${Date.now()}-${c.id}`, due_date
  }));
  if (rows.length > 0) {
    const { error } = await supabase.from('payments').insert(rows);
    if (error) throw error;
  }
  return rows.length;
}

// Generate monthly rent for all active customers (manual button)
app.post('/api/payments/generate-rent', asyncHandler(async (req, res) => {
  const { month, year } = req.body;
  const generated = await generateRent(month, Number(year));
  res.json({ message: `Rent generated for ${generated} customers`, generated });
}));

// Vercel Cron (see vercel.json): creates this month's rent bills once the generate day has arrived.
app.get('/api/cron/daily', asyncHandler(async (req, res) => {
  if (req.user.role !== 'cron' && req.user.role !== 'admin') return res.status(403).json({ error: 'Not allowed' });
  const today = rem.istToday();
  const cfg = rem.readConfig(await loadSettings());
  const settings = await loadSettings();
  const autoRent = settings.auto_generate_rent === 'true'; // off unless the owner turns it on
  let generated = 0;
  if (autoRent && today.day >= cfg.generateDay) generated = await generateRent(today.month, today.year);
  console.log(`⏰ Daily job ${today.iso}: automatic rent ${autoRent ? 'on' : 'off'}, generated ${generated} rent bills`);
  res.json({ date: today.iso, auto_rent: autoRent, generated });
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
  const prev = Number(previous_reading), curr = Number(current_reading);
  if (!room_id || !rem.MONTH_NAMES.includes(month) || !year) return res.status(400).json({ error: 'Room, month and year are required' });
  if (!Number.isFinite(prev) || !Number.isFinite(curr) || curr < prev) return res.status(400).json({ error: 'Current reading must not be less than previous reading' });
  const { data: dup } = await supabase.from('electricity').select('id').eq('room_id', room_id).eq('month', month).eq('year', year).limit(1);
  if (dup && dup.length > 0) return res.status(409).json({ error: `A reading for ${month} ${year} already exists for this room` });
  const units = curr - prev;
  const rate = Number(rate_per_unit) || 8;
  const total = units * rate;
  
  const { data, error } = await supabase
    .from('electricity')
    .insert({ room_id, month, year, previous_reading: prev, current_reading: curr, units_consumed: units, rate_per_unit: rate, total_amount: total })
    .select()
    .single();
  
  if (error) throw error;
  res.json({ id: data.id, units_consumed: units, total_amount: total, message: 'Reading added successfully' });
}));

app.delete('/api/electricity/:id', asyncHandler(async (req, res) => {
  const { data: reading } = await supabase.from('electricity').select('status').eq('id', req.params.id).maybeSingle();
  if (reading && reading.status === 'Billed') return res.status(400).json({ error: 'This reading is already added to tenant bills. Undo the split first.' });
  const { error } = await supabase.from('electricity').delete().eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Reading deleted successfully' });
}));

// ---------- Split a room's electricity bill among its active tenants ----------
async function loadReadingWithTenants(id) {
  const { data: reading } = await supabase.from('electricity').select('*, rooms(room_number)').eq('id', id).maybeSingle();
  if (!reading) return {};
  const { data: tenants } = await supabase.from('customers').select('id, name, monthly_rent')
    .eq('room_id', reading.room_id).eq('status', 'Active').order('id');
  return { reading, tenants: tenants || [] };
}

app.get('/api/electricity/:id/split-preview', asyncHandler(async (req, res) => {
  const { reading, tenants } = await loadReadingWithTenants(req.params.id);
  if (!reading) return res.status(404).json({ error: 'Reading not found' });
  const total = Math.round(Number(reading.total_amount));
  const shares = tenants.length ? eb.splitIntoRupees(total, tenants.length) : [];
  res.json({
    reading: { id: reading.id, room_number: reading.rooms?.room_number, month: reading.month, year: reading.year, units: reading.units_consumed, total, status: reading.status },
    tenants: tenants.map((t, i) => ({ id: t.id, name: t.name, share: shares[i] }))
  });
}));

app.post('/api/electricity/:id/apply', asyncHandler(async (req, res) => {
  const { reading, tenants } = await loadReadingWithTenants(req.params.id);
  if (!reading) return res.status(404).json({ error: 'Reading not found' });
  if (tenants.length === 0) return res.status(400).json({ error: 'No active tenants in this room' });
  const total = Math.round(Number(reading.total_amount));
  if (!(total > 0)) return res.status(400).json({ error: 'Bill amount is zero' });

  // Claim first so a double tap cannot split twice
  const { data: claimed, error: claimErr } = await supabase.from('electricity')
    .update({ status: 'Billed' }).eq('id', reading.id).neq('status', 'Billed').select('id');
  if (claimErr) throw claimErr;
  if (!claimed || claimed.length === 0) return res.status(409).json({ error: 'Already added to tenant bills' });

  const cfg = rem.readConfig(await loadSettings());
  const dueDate = rem.dueDateFor(Number(reading.year), rem.MONTH_NAMES.indexOf(reading.month), cfg.dueDay);
  const shares = eb.splitIntoRupees(total, tenants.length);
  const results = [];

  try {
    for (let i = 0; i < tenants.length; i++) {
      const t = tenants[i], share = shares[i];
      if (share === 0) continue;
      const { data: bills } = await supabase.from('payments').select('*')
        .eq('customer_id', t.id).eq('month', reading.month).eq('year', reading.year).in('payment_type', RENT_TYPES).order('id');
      const open = (bills || []).find(b => b.status === 'Pending');
      let paymentId, mode;

      if (open) {                                   // add EB to this month's unpaid bill
        const p = eb.parseBill(open);
        const newEb = p.eb + share;
        await supabase.from('payments').update({ amount: Number(open.amount) + share, payment_type: 'Rent + EB', notes: eb.buildNotes(p.rent, newEb, p.suffix) }).eq('id', open.id);
        paymentId = open.id; mode = 'merged';
      } else if ((bills || []).length > 0) {        // rent already paid / under review: bill EB separately
        const { data: created, error } = await supabase.from('payments').insert({
          customer_id: t.id, amount: share, payment_type: 'Electricity', month: reading.month, year: reading.year,
          status: 'Pending', due_date: dueDate, invoice_number: `INV-${Date.now()}-${t.id}`, notes: eb.buildNotes(0, share)
        }).select().single();
        if (error) throw error;
        paymentId = created.id; mode = 'separate';
      } else {                                      // no bill yet: create rent + EB bill
        const rent = Number(t.monthly_rent) || 0;
        const { data: created, error } = await supabase.from('payments').insert({
          customer_id: t.id, amount: rent + share, payment_type: 'Rent + EB', month: reading.month, year: reading.year,
          status: 'Pending', due_date: dueDate, invoice_number: `INV-${Date.now()}-${t.id}`, notes: eb.buildNotes(rent, share)
        }).select().single();
        if (error) throw error;
        paymentId = created.id; mode = 'new';
      }
      const { error: shareErr } = await supabase.from('electricity_shares').insert({ electricity_id: reading.id, customer_id: t.id, payment_id: paymentId, amount: share, mode });
      if (shareErr) throw shareErr;
      results.push({ customer: t.name, share, mode });
    }
  } catch (err) {
    console.error('❌ Electricity split failed midway for reading', reading.id, err.message);
    throw Object.assign(new Error('Split failed midway. Tap Undo Split on this reading, then try again.'), { status: 500 });
  }
  res.json({ message: `Added to ${results.length} tenant bills`, results });
}));

// Undo a split. Only possible while every affected bill is still unpaid.
app.post('/api/electricity/:id/unapply', asyncHandler(async (req, res) => {
  const { data: reading } = await supabase.from('electricity').select('id, status').eq('id', req.params.id).maybeSingle();
  if (!reading) return res.status(404).json({ error: 'Reading not found' });
  const { data: shares } = await supabase.from('electricity_shares').select('*').eq('electricity_id', reading.id);

  const payments = {};
  for (const sh of shares || []) {
    if (!sh.payment_id) continue;
    const { data: p } = await supabase.from('payments').select('*').eq('id', sh.payment_id).maybeSingle();
    if (p && p.status !== 'Pending') return res.status(400).json({ error: 'A tenant has already paid (or sent a screenshot for) a bill with this charge. Fix that bill by hand.' });
    payments[sh.id] = p;
  }

  for (const sh of shares || []) {
    const p = payments[sh.id];
    if (!p) continue;
    if (sh.mode === 'separate') {
      await supabase.from('payments').delete().eq('id', p.id);
    } else {
      const parsed = eb.parseBill(p);
      const newEb = Math.max(0, parsed.eb - Number(sh.amount));
      await supabase.from('payments').update({
        amount: Math.max(0, Number(p.amount) - Number(sh.amount)),
        payment_type: newEb > 0 ? 'Rent + EB' : 'Rent',
        notes: eb.buildNotes(parsed.rent, newEb, parsed.suffix)
      }).eq('id', p.id);
    }
  }
  await supabase.from('electricity_shares').delete().eq('electricity_id', reading.id);
  await supabase.from('electricity').update({ status: 'Pending' }).eq('id', reading.id);
  res.json({ message: 'Split undone' });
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

const UPI_ID = /^[a-zA-Z0-9.\-_]{2,100}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;

app.put('/api/settings', asyncHandler(async (req, res) => {
  const updates = req.body || {};
  delete updates.payment_qr_url; // set only by the QR upload endpoint, never by free text

  const current = await loadSettings();
  if ('payment_qr_mode' in updates) {
    if (!['auto', 'image'].includes(updates.payment_qr_mode)) return res.status(400).json({ error: 'QR mode must be auto or image' });
    if (updates.payment_qr_mode === 'image' && !current.payment_qr_url) return res.status(400).json({ error: 'Upload a QR image first' });
  }
  // Payment details end up in QR codes and WhatsApp messages: reject bad values early
  if ('upi_id' in updates && updates.upi_id !== '' && !UPI_ID.test(String(updates.upi_id).trim())) {
    return res.status(400).json({ error: 'UPI ID looks wrong. Example: name@oksbi' });
  }
  for (const k of ['payment_phone', 'owner_phone']) {
    if (k in updates && updates[k] !== '' && auth.digitsOnly(updates[k]).slice(-10).length !== 10) {
      return res.status(400).json({ error: 'Phone number must have 10 digits' });
    }
  }
    if ('hostel_name' in updates && String(updates.hostel_name).trim().length === 0) {
    return res.status(400).json({ error: 'Hostel name cannot be empty' });
  }
  // Bank account (shown to tenants for rent transfers): check the format before it is saved
  if ('bank_account_number' in updates && updates.bank_account_number !== '' && !/^\d{9,18}$/.test(String(updates.bank_account_number).replace(/\s/g, ''))) {
    return res.status(400).json({ error: 'Account number must be 9 to 18 digits' });
  }
  if ('bank_ifsc' in updates && updates.bank_ifsc !== '' && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(String(updates.bank_ifsc).trim())) {
    return res.status(400).json({ error: 'IFSC looks wrong. It has 4 letters, then 0, then 6 letters or digits (example HSBC0600002)' });
  }
  if ('bank_account_name' in updates && updates.bank_account_name !== '' && !/^[A-Za-z][A-Za-z .'-]{1,59}$/.test(String(updates.bank_account_name).trim())) {
    return res.status(400).json({ error: 'Account holder name: letters only, 2 to 60 characters' });
  }
  if ('bank_show' in updates && !['true', 'false'].includes(String(updates.bank_show))) {
    return res.status(400).json({ error: 'bank_show must be true or false' });
  }
  for (const k of Object.keys(updates)) {
    if (typeof updates[k] === 'string') updates[k] = updates[k].trim().slice(0, 200);
  }
    for (const k of ['payment_phone', 'owner_phone']) {
    if (updates[k]) updates[k] = auth.digitsOnly(updates[k]).slice(-10); // digits only: used in wa.me links
  }
  if (updates.bank_account_number) updates.bank_account_number = String(updates.bank_account_number).replace(/\s/g, '');
  if (updates.bank_ifsc) updates.bank_ifsc = String(updates.bank_ifsc).toUpperCase();
  // The Activity Log lists which settings changed, never their values (bank details are private)
  req.auditDetails = { changed: Object.keys(updates).filter(k => !isSecretSetting(k)) };
  for (const [key, value] of Object.entries(updates)) {
    if (isSecretSetting(key)) continue; // admin credentials are managed via /api/admin/change-password
    await supabase.from('settings').upsert({ key, value }, { onConflict: 'key' });
  }

  // An uploaded QR belongs to the old UPI ID. Drop it when the UPI ID changes so tenants never pay the wrong account.
  let qrCleared = false;
  if ('upi_id' in updates && current.payment_qr_url && updates.upi_id !== (current.upi_id || '')) {
    await removePublicPhoto(current.payment_qr_url).catch(() => {});
    await supabase.from('settings').upsert({ key: 'payment_qr_url', value: '' }, { onConflict: 'key' });
    await supabase.from('settings').upsert({ key: 'payment_qr_mode', value: 'auto' }, { onConflict: 'key' });
    qrCleared = true;
  }
  res.json({ message: 'Settings updated successfully', qr_cleared: qrCleared });
}));

// ---------- Payment QR image (the owner's own GPay / PhonePe QR) ----------
// The browser reads the UPI ID out of the QR and refuses a QR that belongs to a different UPI ID.
app.post('/api/settings/payment-qr', upload.single('qr'), asyncHandler(async (req, res) => {
  if (!req.file || !req.file.mimetype.startsWith('image/')) return res.status(400).json({ error: 'Please choose an image' });
  if (req.file.size > 2 * 1024 * 1024) return res.status(400).json({ error: 'Image is too large. Maximum 2MB.' });
  const current = await loadSettings();
  const url = await savePublicPhoto('payment-qr', req.file);
  if (current.payment_qr_url) await removePublicPhoto(current.payment_qr_url).catch(() => {});
  await supabase.from('settings').upsert({ key: 'payment_qr_url', value: url }, { onConflict: 'key' });
  await supabase.from('settings').upsert({ key: 'payment_qr_mode', value: 'image' }, { onConflict: 'key' });
  res.json({ payment_qr_url: url, payment_qr_mode: 'image' });
}));

app.post('/api/settings/payment-qr/remove', asyncHandler(async (req, res) => {
  const current = await loadSettings();
  if (current.payment_qr_url) await removePublicPhoto(current.payment_qr_url).catch(() => {});
  await supabase.from('settings').upsert({ key: 'payment_qr_url', value: '' }, { onConflict: 'key' });
  await supabase.from('settings').upsert({ key: 'payment_qr_mode', value: 'auto' }, { onConflict: 'key' });
  res.json({ payment_qr_url: '', payment_qr_mode: 'auto' });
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
    .select('*')
    .eq('id', req.params.id)
    .single();
  if (error || !customer) return res.status(404).json({ error: 'Tenant not found' });
  await attachRoomBed(customer);

  let { data: payments } = await supabase
    .from('payments')
    .select('id, amount, payment_type, payment_method, payment_date, due_date, month, year, status, invoice_number, notes, proof_url, proof_uploaded_at, published_at')
    .eq('customer_id', req.params.id)
    .order('created_at', { ascending: false });
  // Tenants see only published bills. Drafts from the Bills page stay hidden until the owner publishes.
  if (req.user.role === 'tenant') payments = (payments || []).filter(p => p.published_at);
  await signFields(payments || [], ['proof_url']);

  const { data: settingsData } = await supabase.from('settings').select('*');
  const settingsObj = {};
  (settingsData || []).forEach(s => { settingsObj[s.key] = s.value; });

  const tenantOut = { ...customer };
  await publicCustomers(tenantOut);

  res.json({
    tenant: tenantOut,
    payments: payments || [],
    hostel: {
      name: settingsObj.hostel_name || "BISMI MEN'S PLAZA",
      upi_id: settingsObj.upi_id || '',
      payment_phone: settingsObj.payment_phone || '',
      owner_phone: settingsObj.owner_phone || settingsObj.payment_phone || '',
            bank: rem.hasBank(settingsObj) ? {
        account_name: settingsObj.bank_account_name, account_number: settingsObj.bank_account_number,
        ifsc: settingsObj.bank_ifsc, bank_name: settingsObj.bank_name || '', branch: settingsObj.bank_branch || ''
      } : null,
      payment_qr_mode: settingsObj.payment_qr_mode === 'image' && settingsObj.payment_qr_url ? 'image' : 'auto',
      payment_qr_url: settingsObj.payment_qr_mode === 'image' ? (settingsObj.payment_qr_url || '') : ''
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
  await waitForAdmin();

  const { data: admin, error } = await supabase.from('admins').select('*').eq('username', username).maybeSingle();
  if (error) throw error;

  const ok = admin && await auth.verifyPassword(password, admin.password_hash);
  if (!ok) {
    await auth.recordFail(key);
    await audit.record({ actor: { role: 'unknown' }, method: 'POST', path: '/admin/login', ip: req.ip, action: `Failed admin login for "${username.slice(0, 40)}"` });
    return res.status(401).json(LOGIN_FAILED);
  }

  await auth.clearFails(key);
  await audit.record({ actor: { role: 'admin', id: admin.id, name: admin.username }, method: 'POST', path: '/admin/login', ip: req.ip, action: 'Admin logged in' });
  const token = auth.signToken({ role: 'admin', id: admin.id, name: admin.username, mustChangePassword: admin.must_change_password });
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
  const token = auth.signToken({ role: 'admin', id: admin.id, name: admin.username, mustChangePassword: false });
  res.json({ success: true, token, message: 'Password changed successfully' });
}));

// First start: create the admin account from the old settings values (or defaults) and remove the plain-text password.
async function ensureAdmin() {
  const { data: existing, error } = await supabase.from('admins').select('id').limit(1);
  if (error) {
    const hint = error.code === '42P01' || /does not exist|schema cache/i.test(error.message || '')
      ? 'Table "admins" is missing. Run backend/migrations/001_auth_and_payment_proof.sql in Supabase SQL Editor.'
      : 'Could not read "admins" table.';
    console.error(`❌ ${hint} [${error.code || 'no-code'}] ${error.message || error}`);
    return false;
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
    if (insErr) { console.error('❌ Could not create admin:', insErr.message); return false; }
    console.log(`🔐 Admin account "${username}" created${usedDefault ? ' (default password, change required at first login)' : ''}`);
  }
  if (rows && rows.length > 0) {
    await supabase.from('settings').delete().in('key', ['admin_username', 'admin_password']);
    console.log('🧹 Removed plain-text admin credentials from settings table');
  }
  return true;
}

// ==================== AUTH - TENANT ====================
// Login = phone number + password. Initial password = last 4 digits of the phone number.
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

  // Only the columns needed to check the password (no embeds, no Aadhaar etc.)
  const { data: candidates, error } = await supabase
    .from('customers')
    .select('id, name, phone, password_hash')
    .eq('status', 'Active');
  if (error) throw error;

  const matches = (candidates || []).filter(c => auth.digitsOnly(c.phone).slice(-10) === phone);
  const verified = [];
  for (const c of matches) {
    if (await checkTenantPassword(c, password)) verified.push(c);
  }
  // Two active records on one phone number would mix up whose profile the tenant edits
  if (verified.length > 1) {
    return res.status(409).json({ error: 'This phone number is saved twice. Please ask the owner to fix it.' });
  }
  const customer = verified[0] || null;
  if (!customer) {
    await auth.recordFail(key);
    await audit.record({ actor: { role: 'unknown' }, method: 'POST', path: '/tenant/login', ip: req.ip, action: `Failed tenant login (phone ending ${phone.slice(-4)})` });
    return res.status(401).json({ error: 'Invalid phone number or password' });
  }

  await auth.clearFails(key);
  await audit.record({ actor: { role: 'tenant', id: customer.id, name: customer.name }, method: 'POST', path: '/tenant/login', ip: req.ip, action: 'Tenant logged in' });
  // Load the full profile for this one tenant, with room and bed names
  const { data: full, error: fullErr } = await supabase.from('customers').select('*').eq('id', customer.id).maybeSingle();
  if (fullErr || !full) throw fullErr || new Error('Tenant not found');
  const tenant = { ...full };
  await attachRoomBed(tenant);
  await publicCustomers(tenant);
  res.json({ success: true, role: 'tenant', token: auth.signToken({ role: 'tenant', id: customer.id, name: customer.name }), tenant });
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
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  const issues = data || [];

  // Who raised it: name, phone, photo, room and bed (looked up separately; customers and beds reference each other)
  const ids = [...new Set(issues.map(i => i.customer_id))];
  const { data: tenants } = ids.length
    ? await supabase.from('customers').select('id, name, phone, photo, status, room_id, bed_id').in('id', ids)
    : { data: [] };
  await attachRoomBed(tenants || []);
  await signFields(tenants || [], ['photo']);
  const byId = Object.fromEntries((tenants || []).map(t => [t.id, t]));

  res.json(issues.map(i => {
    const t = byId[i.customer_id] || {};
    return {
      ...i,
      customer_name: t.name || null, customer_phone: t.phone || null, customer_photo: t.photo || null,
      customer_status: t.status || null, room_number: t.room_number || null, bed_number: t.bed_number || null
    };
  }));
}));

// Open issues for the badge in the menu
app.get('/api/issues/count', asyncHandler(async (req, res) => {
  const { data, error } = await supabase.from('issues').select('id, status').in('status', ['Open', 'In Progress']);
  if (error) throw error;
  res.json({ open: (data || []).filter(i => i.status === 'Open').length, in_progress: (data || []).filter(i => i.status === 'In Progress').length });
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

// ==================== RENT REMINDERS (WhatsApp, admin taps Send) ====================
// Who needs a reminder today: due in 3 days, due today, or overdue. Skips tenants who already
// uploaded a screenshot (Under Review) and anyone reminded recently.
app.get('/api/reminders/pending', asyncHandler(async (req, res) => {
  const settings = await loadSettings();
  const cfg = rem.readConfig(settings);
  const today = rem.istToday();

  const { data: pending, error } = await supabase
    .from('payments')
        .select('*, customers(name, phone, status, rooms(room_number))')
    .eq('status', 'Pending')
    .not('published_at', 'is', null);
  if (error) throw error;

  const hostelName = settings.hostel_name || "BISMI MEN'S PLAZA";
  const upiId = settings.upi_id || '';
  const paymentPhone = settings.payment_phone || '';

  const reminders = [];
  for (const payment of pending || []) {
    const c = payment.customers;
    if (!c || c.status !== 'Active' || !c.phone) continue;
    // Older bills (added by hand) may have no due date: use the due day of their month
    if (!payment.due_date) {
      const mi = rem.MONTH_NAMES.indexOf(payment.month);
      if (mi < 0 || !payment.year) continue;
      payment.due_date = rem.dueDateFor(Number(payment.year), mi, cfg.dueDay);
    }
    const result = rem.reminderStage(payment, today.iso, cfg);
    if (!result) continue;

    const message = rem.buildMessage({ name: c.name, payment, stage: result.stage, days: result.days, hostelName, upiId, paymentPhone, bank: rem.bankLine(settings, payment.amount) });
    const phone = auth.digitsOnly(c.phone).slice(-10);
    reminders.push({
      payment_id: payment.id, name: c.name, phone, room: c.rooms?.room_number || '',
      amount: payment.amount, month: payment.month, year: payment.year, due_date: payment.due_date,
      stage: result.stage, days: result.days, reminder_count: payment.reminder_count || 0,
      whatsapp_link: `https://wa.me/91${phone}?text=${encodeURIComponent(message)}`
    });
  }
  const order = { overdue: 0, due: 1, upcoming: 2 };
  reminders.sort((a, b) => order[a.stage] - order[b.stage] || b.days - a.days);
  res.json(reminders);
}));

// Admin tapped "Send": remember it so the tenant is not reminded again too soon
app.post('/api/payments/:id/reminded', asyncHandler(async (req, res) => {
  const { data: p } = await supabase.from('payments').select('reminder_count').eq('id', req.params.id).maybeSingle();
  if (!p) return res.status(404).json({ error: 'Payment not found' });
  const { error } = await supabase.from('payments')
    .update({ last_reminded_at: new Date().toISOString(), reminder_count: (p.reminder_count || 0) + 1 })
    .eq('id', req.params.id);
  if (error) throw error;
  res.json({ message: 'Reminder recorded' });
}));

// ==================== MONTHLY BILLS (owner types rent + EB per tenant) ====================
const BILL_TYPES = [...billing.RENT_TYPES, billing.EB_TYPE];

function parseBillingMonth(req, res) {
  const year = parseInt(req.params.year, 10);
  const month = req.params.month;
  if (!rem.MONTH_NAMES.includes(month) || !Number.isInteger(year) || year < 2000 || year > 2100) {
    res.status(400).json({ error: 'Invalid month or year' });
    return null;
  }
  return { month, year };
}

const groupBy = (list, key) => list.reduce((m, x) => { (m[x[key]] = m[x[key]] || []).push(x); return m; }, {});

// Everything the Bills page needs: active tenants by room, with this month's amounts and last month's for reference
app.get('/api/billing/:year/:month', asyncHandler(async (req, res) => {
  const ym = parseBillingMonth(req, res);
  if (!ym) return;
  const { month, year } = ym;
  const monthIndex = rem.MONTH_NAMES.indexOf(month);
  const prev = new Date(Date.UTC(year, monthIndex - 1, 1));
  const prevMonth = rem.MONTH_NAMES[prev.getUTCMonth()], prevYear = prev.getUTCFullYear();

  const settings = await loadSettings();
  const cfg = rem.readConfig(settings);
  const dueDateISO = rem.dueDateFor(year, monthIndex, cfg.dueDay);

  const [{ data: tenants, error: tErr }, { data: rooms }, { data: bills }, { data: lastBills }] = await Promise.all([
    supabase.from('customers').select('id, name, phone, monthly_rent, room_id').eq('status', 'Active').order('name'),
    supabase.from('rooms').select('id, room_number').order('room_number'),
    supabase.from('payments').select('*').eq('month', month).eq('year', year).in('payment_type', BILL_TYPES),
    supabase.from('payments').select('*').eq('month', prevMonth).eq('year', prevYear).in('payment_type', BILL_TYPES)
  ]);
  if (tErr) throw tErr;

  const billsBy = groupBy(bills || [], 'customer_id');
  const lastBy = groupBy(lastBills || [], 'customer_id');
  const hostelName = settings.hostel_name || "BISMI MEN'S PLAZA";

  const rowFor = (t) => {
    const mine = billsBy[t.id] || [];
    const s = billing.summarize(mine, t.monthly_rent);
    const last = lastBy[t.id] ? billing.summarize(lastBy[t.id], 0) : null;

    // WhatsApp message for what is still unpaid this month
    const due = mine.filter(b => b.status === 'Pending' && b.published_at).map(b => eb.parseBill(b));
    const rentDue = due.reduce((x, d) => x + d.rent, 0), ebDue = due.reduce((x, d) => x + d.eb, 0);
    const phone = auth.digitsOnly(t.phone).slice(-10);
    const link = due.length && phone
      ? `https://wa.me/91${phone}?text=${encodeURIComponent(rem.buildBillMessage({
          name: t.name, month, year, rentDue, ebDue, totalDue: rentDue + ebDue, dueDateISO,
          hostelName, upiId: settings.upi_id || '', paymentPhone: settings.payment_phone || '', bank: rem.bankLine(settings, rentDue + ebDue)
        }))}`
      : null;

    return {
      customer_id: t.id, name: t.name, monthly_rent: Number(t.monthly_rent) || 0,
      rent: s.rent, eb: s.eb, rent_locked: s.rentLocked, eb_locked: s.ebLocked,
      status: s.status, total: s.total, has_bill: mine.length > 0, draft: s.draft, seen: s.seen,
      last: last ? { rent: last.rent, eb: last.eb } : null,
      whatsapp_link: link
    };
  };

  const byRoom = groupBy(tenants || [], 'room_id');
  const groups = (rooms || []).filter(r => byRoom[r.id]).map(r => ({ room_id: r.id, room_number: r.room_number, tenants: byRoom[r.id].map(rowFor) }));
  if (byRoom['null'] || byRoom['undefined']) {
    groups.push({ room_id: null, room_number: 'No room', tenants: (byRoom['null'] || []).map(rowFor) });
  }
  const all = groups.flatMap(g => g.tenants);
  res.json({
    month, year, due_date: dueDateISO, hostel_name: hostelName, rooms: groups,
    counts: {
      drafts: all.filter(t => t.draft).length,                       // bills tenants cannot see yet
      published: all.filter(t => t.has_bill && !t.draft).length,
      unseen: all.filter(t => t.seen === false).length
    }
  });
}));

// Save the sheet. Safe to run again: unchanged rows are skipped, paid bills are never touched.
app.post('/api/billing/save', asyncHandler(async (req, res) => {
  const { month, rows } = req.body || {};
  const year = parseInt(req.body?.year, 10);
  if (!rem.MONTH_NAMES.includes(month) || !Number.isInteger(year) || year < 2000 || year > 2100) {
    return res.status(400).json({ error: 'Invalid month or year' });
  }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 500) return res.status(400).json({ error: 'No rows to save' });

  const ids = [...new Set(rows.map(r => Number(r.customer_id)).filter(Number.isInteger))];
  const cfg = rem.readConfig(await loadSettings());
  const dueDate = rem.dueDateFor(year, rem.MONTH_NAMES.indexOf(month), cfg.dueDay);

  const [{ data: customers }, { data: bills }] = await Promise.all([
    supabase.from('customers').select('id, name, status').in('id', ids),
    supabase.from('payments').select('*').eq('month', month).eq('year', year).in('customer_id', ids).in('payment_type', BILL_TYPES)
  ]);
  const customerById = Object.fromEntries((customers || []).map(c => [c.id, c]));
  const billsBy = groupBy(bills || [], 'customer_id');

  const tally = { created: 0, updated: 0, unchanged: 0, skipped: [] };
  for (const row of rows) {
    const c = customerById[Number(row.customer_id)];
    if (!c || c.status !== 'Active') { tally.skipped.push({ customer_id: row.customer_id, name: c?.name || '', reason: 'Not an active tenant' }); continue; }

    const plan = billing.planSave(billsBy[c.id] || [], row, {
      customerId: c.id, month, year, dueDate, invoice: `INV-${Date.now()}-${c.id}`
    });
    try {
      for (const op of plan.ops) {
        if (op.type === 'delete') await supabase.from('payments').delete().eq('id', op.id).eq('status', 'Pending');
        else if (op.type === 'update') { const { error } = await supabase.from('payments').update(op.patch).eq('id', op.id).eq('status', 'Pending'); if (error) throw error; }
        else { const { error } = await supabase.from('payments').insert(op.row); if (error) throw error; }
      }
    } catch (err) {
      console.error('❌ Billing save failed for tenant', c.id, err.message);
      throw Object.assign(new Error(`Saved up to before ${c.name}, then failed. Tap Save again to continue.`), { status: 500 });
    }
    if (plan.result === 'skipped') tally.skipped.push({ customer_id: c.id, name: c.name, reason: plan.reason });
    else tally[plan.result] += 1;
  }
  res.json({ message: `${tally.created} created, ${tally.updated} updated`, ...tally });
}));

// Make this month's draft bills visible to tenants
app.post('/api/billing/publish', asyncHandler(async (req, res) => {
  const { month } = req.body || {};
  const year = parseInt(req.body?.year, 10);
  if (!rem.MONTH_NAMES.includes(month) || !Number.isInteger(year)) return res.status(400).json({ error: 'Invalid month or year' });
  const { data, error } = await supabase.from('payments')
    .update({ published_at: new Date().toISOString(), bill_seen_at: null })
    .eq('month', month).eq('year', year).in('payment_type', BILL_TYPES).is('published_at', null).select('id');
  if (error) throw error;
  res.json({ message: `${(data || []).length} bills published`, published: (data || []).length });
}));

// Tenant opened the app: mark their published bills as seen
app.post('/api/tenant/seen', asyncHandler(async (req, res) => {
  if (req.user.role !== 'tenant') return res.status(403).json({ error: 'Not allowed' });
  const { error } = await supabase.from('payments')
    .update({ bill_seen_at: new Date().toISOString() })
    .eq('customer_id', req.user.id).not('published_at', 'is', null).is('bill_seen_at', null);
  if (error) throw error;
  res.json({ ok: true });
}));

// ==================== EXPORT & AUDIT LOG ====================
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Excel download: tenants | payments | expenses | electricity | monthly | backup
app.get('/api/export/:type', asyncHandler(async (req, res) => {
  const type = req.params.type;
  const today = rem.istToday();
  const month = req.query.month ? String(req.query.month) : undefined;
  const year = req.query.year ? Number(req.query.year) : undefined;
  if (month && !rem.MONTH_NAMES.includes(month)) return res.status(400).json({ error: 'Invalid month' });
  if (req.query.year && !Number.isInteger(year)) return res.status(400).json({ error: 'Invalid year' });
  if (type === 'monthly' && (!month || !year)) return res.status(400).json({ error: 'month and year are required' });

  const result = await exporter.buildExport(type, { month, year, today: today.iso });
  if (!result) return res.status(404).json({ error: 'Unknown export type' });
  const buffer = await exporter.toBuffer(result.sheets);

  await audit.record({ actor: req.user, method: 'GET', path: req.path, ip: req.ip, action: `Downloaded ${type} export (${result.filename})` });
  res.set({ 'Content-Type': XLSX_TYPE, 'Content-Disposition': `attachment; filename="${result.filename}"`, 'Cache-Control': 'no-store' });
  res.send(Buffer.from(buffer));
}));

// Recent activity, newest first. ?role=admin|tenant|cron|unknown  ?before=<id> for the next page
app.get('/api/audit', asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  let query = supabase.from('audit_log').select('id, created_at, actor_role, actor_name, action, entity, entity_id, details, ip')
    .order('id', { ascending: false }).limit(limit);
  if (req.query.role) query = query.eq('actor_role', String(req.query.role));
  if (req.query.entity) query = query.eq('entity', String(req.query.entity));
  if (req.query.entity_id) query = query.eq('entity_id', Number(req.query.entity_id));
  if (req.query.before) query = query.lt('id', Number(req.query.before));
  const { data, error } = await query;
  if (error) throw error;
  res.json({ rows: data || [], next_before: data && data.length === limit ? data[data.length - 1].id : null });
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
    res.json({ status: 'healthy', database: 'connected', version: (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7), timestamp: new Date().toISOString() });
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
    error: process.env.NODE_ENV === 'production' ? 'Something went wrong' : err.message,
    code: typeof err.code === 'string' ? err.code : undefined // e.g. PGRST201 or 42501, no sensitive detail
  });
});

// ==================== START SERVER ====================
// Runs on server start / serverless cold start. If it failed (e.g. a brief database hiccup),
// the next admin login tries again instead of staying broken until the next cold start.
let adminReady = ensureAdmin().catch(e => { console.error('❌ ensureAdmin failed:', e.message); return false; });
async function waitForAdmin() {
  if (await adminReady) return;
  adminReady = ensureAdmin().catch(e => { console.error('❌ ensureAdmin retry failed:', e.message); return false; });
  await adminReady;
}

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
