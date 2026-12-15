// The personal layer kept alongside the atlas: notes on each district sales manager, the builders in
// each district (each with its own notes) and favorites.
//
// It lives in this browser's localStorage. A saved copy of the atlas carries a snapshot of it in
// <script id="notes-data">, merged in when that copy is opened. Merging is last-writer-wins per
// field, by timestamp: opening an older copy never overwrites newer notes, and a deleted builder
// stays deleted (an empty tombstone is kept for that).
//
// Notes and favorites belong to the manager (keyed by rep id). Builders belong to the district they
// were added in (keyed by district code), so they stay with the district if its manager changes.

const FIELDS = ['name', 'city', 'contact', 'phone', 'email', 'note'];
const LIMIT = { name: 200, city: 160, contact: 200, phone: 80, email: 200, note: 20000 };
const EMPTY_REP = Object.freeze({ note: '', noteAt: 0, fav: false, favAt: 0, name: '', code: '' });

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const time = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Validates anything read from storage or a file into the current shape, dropping what doesn't fit. */
export function cleanNotebook(raw) {
  const out = { v: 1, reps: {}, builders: {} };
  if (!isObj(raw)) return out;
  if (isObj(raw.reps)) {
    for (const [id, r] of Object.entries(raw.reps)) {
      if (!isObj(r) || !/^[a-z0-9-]{1,80}$/.test(id)) continue;
      out.reps[id] = {
        note: text(r.note, LIMIT.note), noteAt: time(r.noteAt),
        fav: r.fav === true, favAt: time(r.favAt),
        name: text(r.name, 200), code: text(r.code, 16),
      };
    }
  }
  if (isObj(raw.builders)) {
    for (const [id, b] of Object.entries(raw.builders)) {
      if (!isObj(b) || !/^b[a-z0-9]{3,40}$/.test(id)) continue;
      const code = text(b.code, 16);
      if (!code) continue;
      const deleted = b.deleted === true;
      const c = {
        code, rep: text(b.rep, 80), repName: text(b.repName, 200),
        at: time(b.at), created: time(b.created),
        fav: !deleted && b.fav === true, favAt: time(b.favAt), deleted,
      };
      for (const f of FIELDS) c[f] = deleted ? '' : text(b[f], LIMIT[f]);
      out.builders[id] = c;
    }
  }
  return out;
}

/** Merges `from` into `into` (both clean). Returns the rep ids and builder ids whose content changed. */
export function mergeNotebook(into, from) {
  const changed = { reps: new Set(), builders: new Set() };
  for (const [id, s] of Object.entries(from.reps)) {
    let t = into.reps[id];
    if (!t) {
      if (!s.noteAt && !s.favAt) continue;
      t = into.reps[id] = { note: '', noteAt: 0, fav: false, favAt: 0, name: s.name, code: s.code };
    }
    if (s.noteAt > t.noteAt) {
      if (s.note !== t.note) changed.reps.add(id);
      t.note = s.note;
      t.noteAt = s.noteAt;
    }
    if (s.favAt > t.favAt) {
      if (s.fav !== t.fav) changed.reps.add(id);
      t.fav = s.fav;
      t.favAt = s.favAt;
    }
    if (s.name && !t.name) t.name = s.name;
    if (s.code && !t.code) t.code = s.code;
  }
  for (const [id, s] of Object.entries(from.builders)) {
    const t = into.builders[id];
    if (!t) {
      into.builders[id] = { ...s };
      if (!s.deleted) changed.builders.add(id);
      continue;
    }
    if (s.at > t.at) {
      if (s.deleted !== t.deleted || FIELDS.some((f) => s[f] !== t[f])) changed.builders.add(id);
      for (const f of FIELDS) t[f] = s[f];
      t.deleted = s.deleted;
      t.code = s.code;
      t.rep = s.rep;
      t.repName = s.repName;
      t.at = s.at;
    }
    if (s.favAt > t.favAt) {
      if (s.fav !== t.fav && !t.deleted) changed.builders.add(id);
      t.fav = s.fav;
      t.favAt = s.favAt;
    }
    if (t.deleted) t.fav = false;
    if (s.created && (!t.created || s.created < t.created)) t.created = s.created;
  }
  return changed;
}

const count = (c) => ({ reps: c.reps.size, builders: c.builders.size });

/**
 * storage: a Storage that already passed a write test, or null when the browser refuses one
 * embedded: the snapshot a saved copy of the atlas carries, or null
 */
export function createNotebook({ key, storage = null, embedded = null } = {}) {
  let data = cleanNotebook(null);
  let persisted = false;
  let lastStamp = 0;
  const listeners = new Set();
  const undo = new Map();
  // strictly increasing, so two edits in the same millisecond still order correctly
  const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));
  const notify = (kind) => { for (const fn of listeners) fn(kind); };

  function readStored() {
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      return raw ? cleanNotebook(JSON.parse(raw)) : null;
    } catch { return null; }
  }
  function persist() {
    if (!storage) { persisted = false; return false; }
    let synced = null;
    try {
      // pick up anything another tab saved since this one last looked, then write the union
      const stored = readStored();
      if (stored) synced = mergeNotebook(data, stored);
      storage.setItem(key, JSON.stringify(data));
      persisted = true;
    } catch { persisted = false; }
    if (synced && (synced.reps.size || synced.builders.size)) queueMicrotask(() => notify('external'));
    return persisted;
  }

  const stored = readStored();
  if (stored) data = stored;
  const loaded = count(mergeNotebook(data, cleanNotebook(embedded)));
  if (loaded.reps || loaded.builders) persist();
  else persisted = !!storage;

  function ensureRep(id, meta) {
    const r = data.reps[id] || (data.reps[id] = { note: '', noteAt: 0, fav: false, favAt: 0, name: '', code: '' });
    if (meta?.name) r.name = meta.name;
    if (meta?.code) r.code = meta.code;
    return r;
  }
  const withId = ([id, b]) => ({ id, ...b });
  const order = (a, b) => (b.fav - a.fav)
    || (a.name || '￿').localeCompare(b.name || '￿', 'en', { sensitivity: 'base' })
    || a.created - b.created;
  const newId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  return {
    get persisted() { return persisted; },
    /** what a saved copy's snapshot added when this page opened: { reps, builders } */
    loaded,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    rep(id) { return data.reps[id] || EMPTY_REP; },
    setNote(id, note, meta) {
      const v = text(note, LIMIT.note);
      const r = ensureRep(id, meta);
      if (r.note === v) return false;
      r.note = v;
      r.noteAt = stamp();
      persist();
      notify('local');
      return true;
    },
    setRepFav(id, on, meta) {
      const r = ensureRep(id, meta);
      if (r.fav === !!on) return false;
      r.fav = !!on;
      r.favAt = stamp();
      persist();
      notify('local');
      return true;
    },

    builder(id) {
      const b = data.builders[id];
      return b && !b.deleted ? { id, ...b } : null;
    },
    /** live builders in one or more districts: favorites first, then by name */
    buildersIn(codes) {
      const set = new Set([].concat(codes));
      return Object.entries(data.builders).filter(([, b]) => !b.deleted && set.has(b.code)).map(withId).sort(order);
    },
    allBuilders() {
      return Object.entries(data.builders).filter(([, b]) => !b.deleted).map(withId).sort(order);
    },
    addBuilder(code, fields, meta) {
      const id = newId();
      const t = stamp();
      const b = { code, rep: meta?.rep || '', repName: meta?.repName || '', at: t, created: t, fav: false, favAt: 0, deleted: false };
      for (const f of FIELDS) b[f] = text(fields?.[f] ?? '', LIMIT[f]);
      data.builders[id] = b;
      persist();
      notify('local');
      return id;
    },
    updateBuilder(id, fields) {
      const b = data.builders[id];
      if (!b || b.deleted) return false;
      let diff = false;
      for (const f of FIELDS) {
        if (fields[f] === undefined) continue;
        const v = text(fields[f], LIMIT[f]);
        if (b[f] !== v) { b[f] = v; diff = true; }
      }
      if (!diff) return false;
      b.at = stamp();
      persist();
      notify('local');
      return true;
    },
    /** keeps an empty tombstone so the delete wins over older copies; the content is held for undo
        in memory only, so a deleted builder's notes never reach storage or a saved copy */
    deleteBuilder(id) {
      const b = data.builders[id];
      if (!b || b.deleted) return false;
      undo.set(id, { ...b });
      for (const f of FIELDS) b[f] = '';
      b.deleted = true;
      b.fav = false;
      b.at = stamp();
      b.favAt = b.at;
      persist();
      notify('local');
      return true;
    },
    restoreBuilder(id) {
      const keep = undo.get(id);
      const b = data.builders[id];
      if (!keep || !b || !b.deleted) return false;
      for (const f of FIELDS) b[f] = keep[f];
      b.deleted = false;
      b.fav = keep.fav;
      b.at = stamp();
      b.favAt = b.at;
      undo.delete(id);
      persist();
      notify('local');
      return true;
    },
    setBuilderFav(id, on) {
      const b = data.builders[id];
      if (!b || b.deleted || b.fav === !!on) return false;
      b.fav = !!on;
      b.favAt = stamp();
      persist();
      notify('local');
      return true;
    },

    stats() {
      const reps = Object.values(data.reps);
      const builders = Object.values(data.builders).filter((b) => !b.deleted);
      return {
        notes: reps.filter((r) => r.note.trim()).length,
        builders: builders.length,
        favorites: reps.filter((r) => r.fav).length + builders.filter((b) => b.fav).length,
      };
    },
    /** everything, tombstones included, for embedding in a saved copy */
    snapshot() { return JSON.parse(JSON.stringify(data)); },
    /** merges a snapshot read from a file; returns what changed: { reps, builders } */
    importData(raw) {
      const res = count(mergeNotebook(data, cleanNotebook(raw)));
      persist();
      if (res.reps || res.builders) notify('external');
      return res;
    },
    /** call on the window's storage event: merges what another tab saved */
    syncFromStorage() {
      const s = readStored();
      if (!s) return 0;
      const res = mergeNotebook(data, s);
      const n = res.reps.size + res.builders.size;
      if (n) notify('external');
      return n;
    },
  };
}
