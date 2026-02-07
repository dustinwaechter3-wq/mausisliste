// app.js
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

/* =========================
   0) SUPABASE CONFIG
========================= */
const SUPABASE_URL = "https://tzpvpmhjrlyehakfvleq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_3zBV3UPnVhiaoNCqLLqMrQ_lNoapCaA";
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* =========================
   1) HELPERS / STATE
========================= */
const el = (id) => document.getElementById(id);

let suppressRealtime = false;
let roomId = "";
let activeType = "movie"; // Tabs steuern weiterhin, welche Felder im Modal gezeigt werden
let cache = [];
let editingId = null;

function getRoomFromHash() {
  const m = location.hash.match(/room=([A-Za-z0-9_-]{4,32})/);
  return m ? m[1] : "";
}

function makeRoomId(len = 10) {
  // lesbar + ziemlich errat-sicher fürs MVP
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function ensureRoom() {
  roomId = getRoomFromHash();
  if (!roomId) {
    roomId = makeRoomId(10);
    location.hash = `room=${roomId}`;
  }
  el("roomLabel").textContent = roomId;
}

function typeText(type) {
  return type === "movie"
    ? "🎬 Film"
    : type === "series"
    ? "📺 Serie"
    : type === "activity"
    ? "💡 Aktivität"
    : "❤️ Date";
}

function repeatText(rule) {
  if (!rule) return null;
  if (rule === "weekly") return "wöchentlich";
  if (rule === "biweekly") return "alle 2 Wochen";
  if (rule === "monthly") return "monatlich";
  if (rule === "yearly") return "jährlich";
  return rule;
}

function formatMeta(item) {
  const bits = [];

  if (item.type === "movie" || item.type === "series") {
    if (item.rating) bits.push(`⭐ ${item.rating}/5`);
  }

  if (item.type === "activity") {
    if (item.budget != null) bits.push(`💶 ${Number(item.budget).toFixed(0)}€`);
  }

  if (item.type === "date") {
    if (item.when_at) bits.push(`🗓️ ${new Date(item.when_at).toLocaleString("de-DE")}`);
    const rr = repeatText(item.repeat_rule);
    if (rr) bits.push(`🔁 ${rr}`);
  }

  return bits;
}

/* =========================
   2) FILTER + SORT (ALLES ANZEIGEN)
========================= */
function applyFilters(items) {
  const q = el("search").value.trim().toLowerCase();
  const status = el("statusFilter").value;

  const out = items
    // KEIN type-filter mehr => alles bleibt sichtbar
    .filter((i) => {
      if (status === "open") return !i.done;
      if (status === "done") return i.done;
      return true;
    })
    .filter((i) => !q || (i.title ?? "").toLowerCase().includes(q));

  // Intelligente globale Sortierung:
  // - Dates nach Datum (frühestes zuerst)
  // - Filme/Serien nach Rating (höchstes zuerst)
  // - Aktivitäten nach Budget (höchstes zuerst)
  // - sonst newest first
  out.sort((a, b) => {
    // Dates vs Dates
    if (a.type === "date" && b.type === "date") {
      const ad = a.when_at ? new Date(a.when_at).getTime() : Infinity;
      const bd = b.when_at ? new Date(b.when_at).getTime() : Infinity;
      return ad - bd;
    }

    // Movie/Series vs Movie/Series
    const aMS = a.type === "movie" || a.type === "series";
    const bMS = b.type === "movie" || b.type === "series";
    if (aMS && bMS) return (b.rating ?? 0) - (a.rating ?? 0);

    // Activity vs Activity
    if (a.type === "activity" && b.type === "activity") return (b.budget ?? 0) - (a.budget ?? 0);

    // Fallback: newest first
    return new Date(b.created_at ?? 0) - new Date(a.created_at ?? 0);
  });

  return out;
}

/* =========================
   3) RENDER
========================= */
function render() {
  const list = el("list");
  list.innerHTML = "";

  const items = applyFilters(cache);

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "card";
    empty.textContent = "Noch nichts hier. Füg was hinzu 🙂";
    list.appendChild(empty);
    return;
  }

  for (const item of items) {
    const card = document.createElement("div");
    card.className = "card";
    if (item.done) card.style.opacity = "0.55";

    const row = document.createElement("div");
    row.className = "row";

    const left = document.createElement("div");

    const h = document.createElement("div");
    h.className = "h1";
    h.textContent = item.title;

    const meta = document.createElement("div");
    meta.className = "meta";

    // ✅ Typ-Pill immer anzeigen
    const typeLabel = document.createElement("span");
    typeLabel.className = "pill";
    typeLabel.textContent = typeText(item.type);
    meta.appendChild(typeLabel);

    // Restliche Metadaten
    for (const b of formatMeta(item)) {
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = b;
      meta.appendChild(pill);
    }

    left.appendChild(h);
    left.appendChild(meta);

    const right = document.createElement("div");
    right.className = "right";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!item.done;
    cb.addEventListener("change", () => toggleDone(item.id, cb.checked));

    const edit = document.createElement("button");
    edit.className = "iconBtn";
    edit.textContent = "✏️";
    edit.addEventListener("click", () => openModal(item));

    right.appendChild(cb);
    right.appendChild(edit);

    row.appendChild(left);
    row.appendChild(right);

    card.appendChild(row);
    list.appendChild(card);
  }

  // Random-Button aktiv, wenn es offene Items gibt
  const openCount = items.filter((i) => !i.done).length;
  el("randomBtn").disabled = openCount === 0;
}

/* =========================
   4) DB (CRUD)
========================= */
async function load() {
  const { data, error } = await sb
    .from("items")
    .select("*")
    .eq("room_id", roomId);

  if (error) {
    console.error(error);
    return;
  }
  cache = data || [];
  render();
}

async function saveItem(payload) {
  payload.room_id = roomId;
  payload.type = activeType;

  suppressRealtime = true;

  try {
    if (editingId) {
      const { error } = await sb
        .from("items")
        .update({ ...payload, updated_at: new Date().toISOString() })
        .eq("id", editingId);
      if (error) console.error(error);
    } else {
      const { error } = await sb.from("items").insert(payload);
      if (error) console.error(error);
    }

    await load();
  } finally {
    // kurze Verzögerung, damit Realtime-Event nicht doppelt reinballert
    setTimeout(() => (suppressRealtime = false), 300);
  }
}


async function deleteItem(id) {
  const { error } = await sb.from("items").delete().eq("id", id);
  if (error) console.error(error);
  await load();
}

async function toggleDone(id, done) {
  const { error } = await sb
    .from("items")
    .update({ done, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.error(error);
  await load();
}

/* =========================
   5) TABS / MODAL (FELDER)
========================= */
function setTab(type) {
  activeType = type;
  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.type === type);
  });
  showTypeFields();
}

function showTypeFields() {
  el("movieSeriesFields").classList.toggle(
    "hidden",
    !(activeType === "movie" || activeType === "series")
  );
  el("activityFields").classList.toggle("hidden", activeType !== "activity");
  el("dateFields").classList.toggle("hidden", activeType !== "date");
}

function openModal(item = null) {
  editingId = item?.id ?? null;

  // Beim Bearbeiten: Tab-Felder passend zum Item-Typ anzeigen
  if (item?.type) setTab(item.type);

  el("modalTitle").textContent = editingId ? "Bearbeiten" : "Neu";
  el("deleteBtn").classList.toggle("hidden", !editingId);

  el("title").value = item?.title ?? "";
  el("rating").value = item?.rating ?? "";
  el("budget").value = item?.budget ?? "";
  el("repeatRule").value = item?.repeat_rule ?? "";

  el("whenAt").value = item?.when_at ? new Date(item.when_at).toISOString().slice(0, 16) : "";

  showTypeFields();
  el("modal").classList.remove("hidden");
}

function closeModal() {
  el("modal").classList.add("hidden");
  editingId = null;
}

function pickRandom() {
  const pool = applyFilters(cache).filter((i) => !i.done);
  if (pool.length === 0) return;
  const item = pool[Math.floor(Math.random() * pool.length)];
  openModal(item);
}

/* =========================
   6) EVENTS
========================= */
el("tabs").addEventListener("click", (e) => {
  const btn = e.target.closest(".tab");
  if (!btn) return;
  setTab(btn.dataset.type);
});

el("search").addEventListener("input", render);
el("statusFilter").addEventListener("change", render);

el("fab").addEventListener("click", () => openModal());
el("closeModal").addEventListener("click", closeModal);
el("modal").addEventListener("click", (e) => {
  if (e.target === el("modal")) closeModal();
});

el("randomBtn").addEventListener("click", pickRandom);

el("copyLinkBtn").addEventListener("click", async () => {
  await navigator.clipboard.writeText(location.href);
});

el("deleteBtn").addEventListener("click", async () => {
  if (!editingId) return;
  await deleteItem(editingId);
  closeModal();
});

el("form").addEventListener("submit", async (e) => {
  e.preventDefault();

  const submitBtn = e.submitter; // der geklickte Button
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.style.opacity = "0.7";
  }

  try {
    // ... dein payload code bleibt

    await saveItem(payload);
    closeModal();
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.style.opacity = "";
    }
  }
});


/* =========================
   7) INIT + REALTIME
========================= */
window.addEventListener("DOMContentLoaded", async () => {
  // EVENTS (mit Null-Checks)
  el("tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab");
    if (!btn) return;
    setTab(btn.dataset.type);
  });

  el("search")?.addEventListener("input", render);
  el("statusFilter")?.addEventListener("change", render);

  el("fab")?.addEventListener("click", () => openModal());
  el("closeModal")?.addEventListener("click", closeModal);
  el("modal")?.addEventListener("click", (e) => {
    if (e.target === el("modal")) closeModal();
  });

  el("randomBtn")?.addEventListener("click", pickRandom);

  el("copyLinkBtn")?.addEventListener("click", async () => {
    await navigator.clipboard.writeText(location.href);
  });

  el("deleteBtn")?.addEventListener("click", async () => {
    if (!editingId) return;
    await deleteItem(editingId);
    closeModal();
  });

  el("form")?.addEventListener("submit", async (e) => {
    e.preventDefault();

    const payload = {
      title: el("title").value.trim(),
      rating: null,
      budget: null,
      when_at: null,
      repeat_rule: null,
    };

    if (activeType === "movie" || activeType === "series") {
      const r = Number(el("rating").value);
      payload.rating = Number.isFinite(r) ? Math.max(1, Math.min(5, r)) : null;
    }

    if (activeType === "activity") {
      const b = Number(el("budget").value);
      payload.budget = Number.isFinite(b) ? b : null;
    }

    if (activeType === "date") {
      const v = el("whenAt").value;
      payload.when_at = v ? new Date(v).toISOString() : null;
      payload.repeat_rule = el("repeatRule").value || null;
    }

    await saveItem(payload);
    closeModal();
  });

  // INIT
  ensureRoom();
  setTab(activeType);
  await load();

  // REALTIME
  sb.channel(`room:${roomId}`)
.on(
  "postgres_changes",
  { event: "*", schema: "public", table: "items", filter: `room_id=eq.${roomId}` },
  () => {
    if (suppressRealtime) return;
    load();
  }
)

});

