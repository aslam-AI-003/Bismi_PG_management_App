// Room edit rules: add / remove beds, rename beds, and which tenants a rent change could touch. Pure functions, no DB.

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "Room 3 - Bed 2" -> 2. Beds the owner renamed by hand (not in this pattern) return null.
function autoNumber(bedName, roomNumber) {
  const m = String(bedName || '').match(new RegExp(`^${esc(roomNumber)} - Bed (\\d+)$`));
  return m ? Number(m[1]) : null;
}

const MIN_BEDS = 1;
const MAX_BEDS = 20;

// beds: [{ id, bed_number, status, customer_id }]
// Returns { ok, add: [names], remove: [bed ids], blockers: [occupied beds that stand in the way] }
function planBeds({ roomNumber, beds, target }) {
  const wanted = Number(target);
  if (!Number.isInteger(wanted) || wanted < MIN_BEDS || wanted > MAX_BEDS) {
    return { ok: false, error: `Beds must be between ${MIN_BEDS} and ${MAX_BEDS}`, add: [], remove: [], blockers: [] };
  }
  const current = beds.length;
  if (wanted === current) return { ok: true, add: [], remove: [], blockers: [] };

  if (wanted > current) {
    const taken = new Set(beds.map(b => b.bed_number));
    let n = Math.max(0, ...beds.map(b => autoNumber(b.bed_number, roomNumber) || 0));
    const add = [];
    while (add.length < wanted - current) {
      n += 1;
      const name = `${roomNumber} - Bed ${n}`;
      if (!taken.has(name)) add.push(name);
    }
    return { ok: true, add, remove: [], blockers: [] };
  }

  // Fewer beds: only Vacant ones can go, highest bed number first
  const need = current - wanted;
  const vacant = beds.filter(b => b.status !== 'Occupied' && !b.customer_id)
    .sort((a, b) => (autoNumber(b.bed_number, roomNumber) ?? 9999) - (autoNumber(a.bed_number, roomNumber) ?? 9999) || b.id - a.id);
  if (vacant.length >= need) return { ok: true, add: [], remove: vacant.slice(0, need).map(b => b.id), blockers: [] };

  const occupied = beds.filter(b => b.status === 'Occupied' || b.customer_id);
  return { ok: false, error: 'Not enough empty beds. Move or check out the tenants first.', add: [], remove: [], blockers: occupied };
}

// Beds that follow the automatic pattern get the new room name. Hand-named beds stay as they are.
function planRenames({ oldRoom, newRoom, beds }) {
  if (oldRoom === newRoom) return [];
  return beds
    .map(b => ({ id: b.id, from: b.bed_number, n: autoNumber(b.bed_number, oldRoom) }))
    .filter(b => b.n !== null)
    .map(b => ({ id: b.id, from: b.from, to: `${newRoom} - Bed ${b.n}` }));
}

// Tenants of the room with their rent change. follows = they pay exactly the old room rent (so they are ticked by default).
function rentCandidates({ tenants, oldRent, newRent }) {
  return tenants.map(t => ({
    id: t.id, name: t.name, from: Number(t.monthly_rent) || 0, to: Number(newRent),
    follows: Number(t.monthly_rent) === Number(oldRent)
  }));
}

module.exports = { autoNumber, planBeds, planRenames, rentCandidates, MIN_BEDS, MAX_BEDS };
