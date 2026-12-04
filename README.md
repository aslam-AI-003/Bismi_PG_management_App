# 🏠 Bismi PG Management App v3.0

**Full-stack PG/Hostel Management Application**  
Developed by **ASVEN Technology**

---

## 🚀 Tech Stack

| Component | Technology |
|-----------|-----------|
| Frontend | React 18 (Vercel) |
| Backend | Node.js + Express (Vercel serverless) |
| Database | Supabase PostgreSQL |
| Storage | Supabase Storage |
| Auth | Custom (Admin + Tenant login) |

---

## 📋 Features

### Admin Panel
- 🏠 **Dashboard** - Overview with occupancy, income, expenses
- 👥 **Tenants** - Add/manage tenants with ID proof upload
- 🛏️ **Rooms** - Room & bed management
- 💰 **Payments** - Record payments, generate monthly rent
- ⚡ **Electricity** - Reading tracking & billing
- 📤 **Expenses** - Track all expenses by category
- 🎫 **Issues** - Manage tenant complaints
- 📊 **Reports** - Monthly financial reports
- 📱 **WhatsApp** - Send payment reminders

### Tenant Portal
- 👤 Profile view with room/bed details
- 💰 Payment history & pending bills
- 💳 UPI direct payment link
- 🎫 Raise & track issues
- 📥 Download payment receipts

---

## 🛠️ Setup Instructions

### 1. Supabase Database Setup

1. Go to [Supabase Dashboard](https://supabase.com/dashboard)
2. Open your project → **SQL Editor**
3. Run `backend/supabase-schema.sql` (creates tables, indexes, RLS, storage)
4. Run `backend/supabase-functions.sql` (creates RPC functions)

### 2. Backend Setup (Local)

```bash
cd backend
cp .env.example .env
# Edit .env with your Supabase credentials
npm install
npm start
```

### 3. Frontend Setup (Local)

```bash
cd frontend
npm install
# Set API URL (create .env.local)
echo "REACT_APP_API_URL=http://localhost:3001" > .env.local
npm start
```

---

## 🌐 Deployment

### Backend → Vercel (separate project)
1. Vercel → **Add New Project** → same GitHub repo.
2. Set **Root Directory** = `backend`. Framework preset: **Other**. Leave build/output empty.
3. Environment Variables:
   - `SUPABASE_URL` = your Supabase project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = Supabase secret key (`sb_secret_...`)
   - `JWT_SECRET` = long random string
   - `NODE_ENV` = `production`
   - `FRONTEND_URL` = your frontend URL (comma separate if more than one)
   - `CRON_SECRET` = long random string (Vercel Cron sends it automatically; needed for the daily job)
4. Deploy, then open `<backend-url>/api/health`.

### Frontend → Vercel

1. Connect GitHub repo on [Vercel](https://vercel.com)
2. Set:
   - **Root Directory:** `frontend`
   - **Build Command:** `npm run build`
   - **Output Directory:** `build`
3. Add Environment Variable:
   - `REACT_APP_API_URL` = your backend Vercel URL (e.g., `https://bismi-pg-backend.vercel.app`). Redeploy after changing it.

---

## 🔑 First Login
Admin: `admin` / `bismi2024` (only if you never changed it). You must set a new password on first login.
Tenant: phone number + last 4 digits of the phone number.

---
## 📁 Project Structure

```
bismi-pg-app/
├── backend/
│   ├── server.js          # Express API server
│   ├── database.js        # Supabase client
│   ├── package.json       # Dependencies
│   ├── supabase-schema.sql    # Database schema
│   ├── supabase-functions.sql # RPC functions
│   ├── vercel.json        # Vercel config
│   ├── api/index.js       # Vercel entry
│   └── .env.example       # Environment template
├── frontend/
│   ├── public/
│   │   ├── index.html
│   │   ├── logo.png
│   │   ├── manifest.json
│   │   └── sw.js
│   ├── src/
│   │   ├── App.js
│   │   ├── index.js
│   │   ├── styles.css
│   │   └── components/
│   │       ├── Dashboard.js
│   │       ├── Customers.js
│   │       ├── Rooms.js
│   │       ├── Payments.js
│   │       ├── Electricity.js
│   │       ├── Expenses.js
│   │       ├── Issues.js
│   │       ├── Reports.js
│   │       ├── Login.js
│   │       ├── TenantDashboard.js
│   │       └── TenantProfile.js
│   └── package.json
├── vercel.json
└── README.md
```

---

## 🔒 Security Features

- ✅ Helmet.js security headers
- ✅ CORS origin restrictions
- ✅ Rate limiting (200 req/15min API, 10 req/15min auth)
- ✅ File upload validation (5MB max, image/PDF only)
- ✅ Supabase Row Level Security (RLS)
- ✅ Service role key for backend-only access
- ✅ Production error masking

---

## 📞 Support

Developed by **ASVEN Technology**  
GitHub: [github.com/aslam-AI-003/Bismi_PG_management_App](https://github.com/aslam-AI-003/Bismi_PG_management_App)

---
## 🔐 Login & Security (v3.1)
- **Admin:** username + bcrypt password. First login forces a password change.
- **Tenant:** phone number + password. Initial password = last 4 digits of the phone number. Tenant can change it; admin can reset it from the tenant page.
- Every API call needs a login token (JWT). 5 wrong attempts lock that account for 15 minutes.
- ID proofs, photos and payment screenshots are private and served through short-lived signed URLs.

### Payment flow
Tenant pays by UPI → uploads the screenshot in the app → bill shows **Under Review** → admin opens **Payments → Review**, checks the screenshot and taps **Paid** or **Unpaid**.

### Deploy checklist (existing installs)
1. Supabase SQL Editor: run `backend/migrations/001_auth_and_payment_proof.sql` and `003_login_attempts.sql`.
2. Create the Vercel backend project (see above) with its env vars.
3. Frontend project: set `REACT_APP_API_URL` to the backend URL, redeploy.
4. Log in as admin and set a new password.
5. After everything works, run `backend/migrations/002_lock_down_security.sql` (private storage bucket, removes open RLS policies).
6. In Supabase, revoke the old legacy JWT key (it was committed to git earlier).

Note: Vercel limits a request body to 4.5MB. The app shrinks photos before upload; the server accepts up to 4MB.

### Auto rent & reminders (v3.2)
- Run `backend/migrations/004_reminders_and_settings.sql`.
- A Vercel Cron job (`/api/cron/daily`, 9:00 AM IST) creates this month's rent bills for all active tenants. Due day, bill day and reminder lead time are rows in the `settings` table (`due_day`=10, `rent_generate_day`=1, `reminder_days_before`=3).
- **Payments → Reminders to send**: lists tenants due in 3 days, due today, or overdue (every 2 days). Tap **Send** to open WhatsApp with the message ready. Tenants who already uploaded a screenshot are skipped.
- Vercel Hobby plan allows one cron run per day, which is all this needs.

### Checkout settlement & receipts (v3.3)
- Run `backend/migrations/005_settlements.sql`.
- **Tenants → tenant → Check Out**: shows deposit held and unpaid bills, lets you add deductions (damage, cleaning, notice period), calculates the refund (or the balance the tenant must pay), then vacates the bed.
- The deposit pays the oldest unpaid bills first (marked "Deposit Adjustment"), then deductions. A bill only partly covered is split into a Paid part and a Pending remainder.
- Checkout is blocked while a payment screenshot is still "Under Review".
- **Print / Save PDF** works for the settlement receipt, the move-in receipt (tenant page) and rent receipts (tenant app). It uses the browser print dialog, so choose "Save as PDF".
- **Mark Refund Given** records when the refund was handed over.

### Electricity split (v3.4)
- Run `backend/migrations/006_electricity_shares.sql`.
- **Electricity → Split** on a reading divides the room's bill equally among the room's active tenants (whole rupees; the first tenants pay ₹1 more if it does not divide evenly) and adds it to their bill for that month as `EB`.
  - Unpaid rent bill exists: EB is added to it.
  - Rent already paid / under review: a separate "Electricity" bill is created.
  - No bill yet: a Rent + EB bill is created.
- **Undo** removes the charge again, as long as none of the affected bills is paid or under review.
- The previous reading is filled in from the room's last reading. One reading per room per month.
- The split is equal per active tenant. Mid-month joiners/leavers are not prorated.

### Public rooms page (v3.5)
- Run `backend/migrations/007_room_photos.sql` (adds `rooms.photos` and a public `room-photos` storage bucket).
- `https://<your-site>/rooms` needs no login. It lists rooms with a free bed (rent, sharing, AC/Non-AC, photos, beds left) and an **Enquire on WhatsApp** button that opens WhatsApp with a ready message. Rooms that are full or "Under Maintenance" are hidden.
- **Rooms → Share Link** copies the page URL. **Rooms → a room → Add Photo** uploads up to 6 photos per room.
- The WhatsApp number is the `owner_phone` setting, or `payment_phone` if that is empty. Optional `hostel_address` setting shows under the name.
- The API (`GET /api/public/rooms`) returns no tenant data.

### Dashboard charts & defaulters (v3.6)
No migration needed.
- **Income vs Expense** for the last 6 months. Income = rent paid for that bill month; expense = expenses by date.
- **Occupancy** per month, estimated from tenants' check-in / check-out dates (the app keeps no daily history, so old months are approximate; the current month is exact).
- **Defaulters**: tenants with unpaid rent past the due date, biggest balance first, with a WhatsApp **Remind** button. Bills still "Under Review" are not counted.

### Export, backup & audit log (v3.7)
- Run `backend/migrations/008_audit_log.sql`.
- **Export & Backup** (sidebar): Excel (.xlsx) files for tenants, payments (all or one month), expenses, electricity, the monthly report, and a **Full Backup** with every table in one file. Backup contains Aadhaar and phone numbers: keep it private. Passwords and login hashes are never exported.
- **Reports → Print / Save PDF** makes a PDF of the monthly report (browser print dialog).
- **Activity Log** (sidebar): every change (add, edit, delete, payment marked paid, checkout, settings...), admin and tenant logins, failed logins, the daily rent job and data exports, with who did it, when and from which IP. Passwords are never stored and Aadhaar numbers are hidden. It records what was sent, not the old value.
- Supabase's free plan has no downloadable backups, so download the Full Backup regularly.

### Monthly Bills page (v3.8)
- Run `backend/migrations/009_disable_auto_rent.sql` (turns the automatic daily rent bills off).
- **Bills** (first item in the sidebar, second in the bottom bar): pick a month, see every active tenant grouped by room, type **Rent** and **EB** for each, then **Save bills**. The app does no EB calculation; the owner types the final amounts.
  - Rent is pre-filled from the tenant's monthly rent. Last month's amounts show as hints; **Copy last month's amounts** fills them in.
  - Paid / under-review bills are locked (🔒) and never changed. If rent is already paid, EB for that month is saved as a separate Electricity bill.
  - Saving again is safe: unchanged rows are skipped. An empty rent and EB creates no bill.
  - After saving, each tenant gets a **📱 Send** button with the bill message ready.
- Automatic rent bills can be turned back on with `update settings set value = 'true' where key = 'auto_generate_rent';`.
- The old Electricity page (room meter split) and the Payments "Generate Monthly Rent" button were removed from the app. Their API endpoints and old data stay in the database; the Full Backup still includes the Electricity sheet.

### Publish bills + group message (v3.9)
- Run `backend/migrations/010_publish_and_seen.sql`.
- Bills saved on the **Bills** page are **drafts**: tenants cannot see them. Tap **Publish & share on WhatsApp**: the bills become visible in each tenant's login, and WhatsApp opens with one ready message for the PG group (editable first). Tenants log in with phone number + password and see their own Rent + EB + total, due date and a **Pay** button for the exact pending amount.
- Each row shows **Draft**, **Not seen** or **Seen** (the tenant opened the app since the bill was saved or changed). **Remind** sends a personal WhatsApp to one tenant.
- One payment screenshot covers all of a tenant's open bills (rent + EB). Marking one **Paid** or **Unpaid** in Payments → Review applies to every bill with that screenshot.
- Bills made anywhere else (Payments → Add, checkout) are visible to the tenant immediately. Drafts are left out of reminders and the defaulters list.

### Payment details & UPI QR (v4.0)
- **Payment Details** (sidebar): the owner sets the UPI ID, payment phone, WhatsApp number, hostel name and address. No code change needed. Saving checks the UPI ID format and keeps only digits in phone numbers.
- Tenants see a **QR code** with the bill amount already filled in, the UPI ID with a Copy button, and a Pay button for phones. The QR is generated from the UPI ID, so there is no image to upload. The preview on the settings page lets the owner scan it with their own phone to confirm the account.
- The old built-in UPI ID is gone from the code. WhatsApp reminders and bill messages read the saved details.

### Own QR image (v4.1)
No migration needed (uses the public `room-photos` bucket from migration 007).
- **Payment Details → QR code tenants see**: **Auto QR** (made from the UPI ID, with the bill amount) or **my uploaded QR image** (the owner's GPay / PhonePe QR).
- When a QR image is uploaded the browser reads the UPI ID inside it and **blocks the upload if it differs** from the saved UPI ID. Changing the UPI ID removes an uploaded QR, so tenants never see a QR for the wrong account.
- With an uploaded QR the tenant sees "Pay exactly ₹X" (a static QR cannot hold the amount); the Pay button on phones still fills the amount.

### Tenant data fixes (v4.2)
- Run `backend/migrations/011_unique_active_phone.sql` (read the check query at the top first). It allows only one Active tenant per phone number, because the phone number is the login. Nothing is changed or deleted; if duplicates exist the index is refused.
- **Adding a tenant**: the button locks while saving (no double tap). The server refuses a phone number already used by an Active tenant, and a bed that is not Vacant.
- **Editing a tenant**: the form loads the latest saved data, and only the fields you changed are saved, so nothing the tenant saved meanwhile is overwritten. Two Active tenants cannot end up on the same phone number; tenant login stops with a clear message if it ever happens.
- **Recent changes** on each tenant page: who changed what, from → to, and when (works for tenant self-edits too). Changes made by the tenant are listed as "Tenant updated own profile: emergency name (empty) → ...".
- Admin tenant page shows the photo (admin can change it), Emergency Name and Phone separately with a call link. **View Profile** now shows photo, email, address and emergency contact.
- Tenant photo / ID proof upload: the phone offers Camera, Gallery and Files (it was forced to the camera). The ID proof can also be a PDF (e-Aadhaar); the profile photo must be an image.
- **Issues**: shows who raised it with photo, phone, call and WhatsApp buttons, room and bed. The menu shows a red count of open issues.
- **Password show / hide** (👁) on admin login, tenant login and change-password.

### Rooms: full edit, beds, delete, move tenant (v4.3)
No migration needed.
- **Edit Room** changes everything: name, floor, type, **number of beds** (sharing always equals the number of beds), rent per bed, status, note. **Save** first shows a summary popup, then **Confirm** writes it.
  - More beds: new beds are added ("Room 3 - Bed 4"). Fewer beds: only **empty** beds are removed (highest number first). If there are not enough empty beds, a popup lists the tenants with a **Move** button, and nothing is changed.
  - Renaming the room renames beds that follow the automatic name ("Room 3 - Bed 1"). Beds you named yourself are left alone.
  - Changing the rent asks which tenants to update. Tenants paying exactly the old room rent are ticked; tenants with a custom rent are not. Existing bills are never changed; the next bill uses the new rent.
- **Beds**: ✏ rename any bed, 🗑 remove an empty bed, 🔁 move the tenant out of an occupied bed.
- **Delete room** is refused while tenants live in it; a popup lists them with **Move** buttons. An empty room is deleted with its beds (its old electricity readings go too, they stay in the Full Backup).
- **Move tenant** (tenant page: 🔁 Move room / bed, or the bed card): pick a room and an empty bed; the rent stays the same unless you choose the new room's rent. The new bed is taken first and the old one freed, so a bed can never end up with two tenants.
- Every change is written to the Activity Log in plain words.

### Payment screen redesign: bank transfer, UPI ID, UTR (v4.4)
- Run `backend/migrations/012_payment_reference.sql` (optional UTR column; screenshots still work without it).
- **Payment Details → Bank account**: holder name, account number (typed twice), IFSC, bank, branch, and a switch **Tenants-ku bank transfer details kaattu**. Saved in the `settings` table, never in the code. The Activity Log records that bank details changed, not the values. Send ₹1 from your own account first to confirm the details.
- **Tenant Pay card**: bills up to ₹2,000 show the UPI QR and the Pay button as before. **Above ₹2,000** UPI apps refuse payment links and gallery QR codes for personal accounts, so the card leads with the UPI ID (copy and paste into the UPI app) and the bank account (copy buttons), and keeps the QR folded away for scanning from another phone.
- Tenants can type an optional **UTR / reference number** with the screenshot. It shows next to the screenshot in Payments → Review so you can match it with the bank statement.
- WhatsApp reminders and bill messages for amounts above ₹2,000 get one extra line with the bank account when the switch is on. The group announcement never contains bank details.
