// Private file storage helpers (Supabase Storage, bucket "uploads").
// DB columns store the object path. Older rows may hold a full public URL; both are handled.
const { v4: uuidv4 } = require('uuid');
const supabase = require('./database');

const BUCKET = 'uploads';
const SIGNED_URL_SECONDS = 60 * 60;
const EXT_BY_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

// Turn a stored value (path or legacy public URL) into a bucket path, or null.
function toPath(value) {
  if (!value || typeof value !== 'string') return null;
  const m = value.match(/\/object\/(?:public|sign|authenticated)\/uploads\/([^?]+)/);
  if (m) return decodeURIComponent(m[1]);
  if (/^https?:\/\//i.test(value)) return null;
  return value;
}

// Replace file fields on rows with short-lived signed URLs (one batched call).
async function signFields(rows, fields) {
  const list = Array.isArray(rows) ? rows : [rows];
  const paths = new Set();
  for (const row of list) {
    if (!row) continue;
    for (const f of fields) { const p = toPath(row[f]); if (p) paths.add(p); }
  }
  if (paths.size === 0) return rows;

  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls([...paths], SIGNED_URL_SECONDS);
  if (error) throw error;
  const urlByPath = {};
  (data || []).forEach(d => { if (d.path && d.signedUrl) urlByPath[d.path] = d.signedUrl; });

  for (const row of list) {
    if (!row) continue;
    for (const f of fields) {
      const p = toPath(row[f]);
      if (p) row[f] = urlByPath[p] || null;
    }
  }
  return rows;
}

// Upload a multer memory file under folder/ and return the stored object path.
async function saveFile(folder, file) {
  const ext = EXT_BY_MIME[file.mimetype] || 'bin';
  const path = `${folder}/${uuidv4()}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file.buffer, {
    contentType: file.mimetype,
    upsert: false
  });
  if (error) throw error;
  return path;
}

// ---------- Public room photos (separate public bucket) ----------
const PUBLIC_BUCKET = 'room-photos';

async function savePublicPhoto(folder, file) {
  const ext = EXT_BY_MIME[file.mimetype] || 'jpg';
  const path = `${folder}/${uuidv4()}.${ext}`;
  const { error } = await supabase.storage.from(PUBLIC_BUCKET).upload(path, file.buffer, { contentType: file.mimetype, upsert: false });
  if (error) throw error;
  return supabase.storage.from(PUBLIC_BUCKET).getPublicUrl(path).data.publicUrl;
}

async function removePublicPhoto(url) {
  const m = String(url).match(/\/object\/public\/room-photos\/([^?]+)/);
  if (!m) return;
  await supabase.storage.from(PUBLIC_BUCKET).remove([decodeURIComponent(m[1])]);
}

module.exports = { signFields, saveFile, toPath, savePublicPhoto, removePublicPhoto };
