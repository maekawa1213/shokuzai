'use strict';

/* ========== 保存 ========== */
const KEY_ITEMS = 'fs_items_v1';        // 在庫の食材
const KEY_PRODUCTS = 'fs_products_v1';  // バーコード → 商品名などの記憶
const KEY_HINT = 'fs_hint_closed';
const SOON_DAYS = 3;                    // 「期限間近」とみなす日数

function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
  catch { return fallback; }
}
function save(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; }
  catch { toast('保存できませんでした（容量不足の可能性）'); return false; }
}

let items = load(KEY_ITEMS, []);
let products = load(KEY_PRODUCTS, {});
let filter = 'all';
let query = '';
let editingId = null;

const saveItems = () => save(KEY_ITEMS, items);
const saveProducts = () => save(KEY_PRODUCTS, products);

/* ========== 日付 ========== */
const pad = n => String(n).padStart(2, '0');
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const todayStr = () => fmt(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d); };
const diffDays = (a, b) => Math.round((parse(a) - parse(b)) / 86400000);
const daysLeft = s => diffDays(s, todayStr());
function jpDate(s) {
  const d = parse(s);
  const y = d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}/` : '';
  return `${y}${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]})`;
}

function statusOf(it) {
  const n = daysLeft(it.expires);
  if (n < 0) return 'expired';
  if (n <= SOON_DAYS) return 'soon';
  return 'ok';
}
function dueLabel(it) {
  const n = daysLeft(it.expires);
  if (n < 0) return `${-n}日すぎ`;
  if (n === 0) return '今日まで';
  if (n === 1) return '明日まで';
  return `あと${n}日`;
}

/* ========== 共通 ========== */
const $ = s => document.querySelector(s);
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

let toastTimer = null;
function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.run(); el.hidden = true; };
    el.appendChild(b);
  }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 5000 : 2500);
}

/* ========== 一覧表示 ========== */
function render() {
  let expired = 0, soon = 0;
  for (const it of items) {
    const s = statusOf(it);
    if (s === 'expired') expired++; else if (s === 'soon') soon++;
  }
  $('#summary').innerHTML = `
    <button class="stat bad" data-jump="expired"><b>${expired}</b><span>期限切れ</span></button>
    <button class="stat soon" data-jump="soon"><b>${soon}</b><span>${SOON_DAYS}日以内</span></button>
    <button class="stat" data-jump="all"><b>${items.length}</b><span>在庫の合計</span></button>`;

  const q = query.trim().toLowerCase();
  const shown = items
    .filter(it => {
      if (filter === 'expired' || filter === 'soon') { if (statusOf(it) !== filter) return false; }
      else if (filter !== 'all' && it.place !== filter) return false;
      if (q && !(`${it.name} ${it.note || ''} ${it.barcode || ''}`.toLowerCase().includes(q))) return false;
      return true;
    })
    .sort((a, b) => a.expires.localeCompare(b.expires) || a.name.localeCompare(b.name, 'ja'));

  const list = $('#list');
  if (!items.length) {
    list.innerHTML = `<div class="empty"><b>まだ食材がありません</b>下の「スキャンして追加」から<br>バーコードを読み取って登録しましょう</div>`;
    return;
  }
  if (!shown.length) {
    list.innerHTML = `<div class="empty">該当する食材はありません</div>`;
    return;
  }
  list.innerHTML = shown.map(it => {
    const s = statusOf(it);
    const qty = Number(it.qty) > 1 ? ` · ×${it.qty}` : '';
    const note = it.note ? ` · ${esc(it.note)}` : '';
    return `
      <article class="card s-${s}" data-id="${esc(it.id)}">
        <div class="name">${esc(it.name)}</div>
        <div class="meta">${esc(it.place)} · 購入 ${jpDate(it.purchased)}${qty}${note}</div>
        <div class="due">
          <span class="badge">${dueLabel(it)}</span>
          <span class="date">${esc(it.kind || '消費')} ${jpDate(it.expires)}</span>
          <button class="use-btn" data-use="${esc(it.id)}">使った</button>
        </div>
      </article>`;
  }).join('');
}

function setFilter(f) {
  filter = f;
  document.querySelectorAll('#filters .chip').forEach(c => c.classList.toggle('active', c.dataset.f === f));
  render();
}

function useOne(id) {
  const idx = items.findIndex(x => x.id === id);
  if (idx < 0) return;
  const it = items[idx];
  const before = { ...it };
  if (Number(it.qty) > 1) {
    it.qty = Number(it.qty) - 1;
    saveItems(); render();
    toast(`${it.name} 残り${it.qty}`, { label: '元に戻す', run: () => restore(before, idx) });
  } else {
    items.splice(idx, 1);
    saveItems(); render();
    toast(`${it.name} を使い切りました`, { label: '元に戻す', run: () => restore(before, idx) });
  }
}
function restore(item, idx) {
  const cur = items.findIndex(x => x.id === item.id);
  if (cur >= 0) items[cur] = item; else items.splice(Math.min(idx, items.length), 0, item);
  saveItems(); render();
}

/* ========== 追加・編集 ========== */
const dlg = $('#editDialog');
const form = $('#editForm');
const f = name => form.elements[name];

function setRadio(name, value) {
  const el = form.querySelector(`input[name="${name}"][value="${value}"]`);
  if (el) el.checked = true;
}

function openEdit(item, preset = {}) {
  editingId = item ? item.id : null;
  const d = item || {
    name: '', barcode: '', purchased: todayStr(), expires: '', kind: '消費', qty: 1, place: '冷蔵', note: '', ...preset
  };
  $('#editTitle').textContent = item ? '食材を編集' : '食材を追加';
  f('name').value = d.name || '';
  f('barcode').value = d.barcode || '';
  f('purchased').value = d.purchased || todayStr();
  f('expires').value = d.expires || '';
  f('qty').value = d.qty || 1;
  f('note').value = d.note || '';
  setRadio('kind', d.kind || '消費');
  setRadio('place', d.place || '冷蔵');
  $('#lookupStatus').textContent = '';
  $('#deleteBtn').hidden = !item;
  form.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  if (!dlg.open) dlg.showModal();
}

function applyKnownProduct(code) {
  const p = products[code];
  if (!p) return false;
  if (!f('name').value) f('name').value = p.name;
  if (p.place) setRadio('place', p.place);
  if (p.kind) setRadio('kind', p.kind);
  if (p.shelfDays != null && !f('expires').value) f('expires').value = addDays(f('purchased').value || todayStr(), p.shelfDays);
  $('#lookupStatus').textContent = '前回の登録内容を反映しました（期限は前回と同じ日数で仮入力）';
  return true;
}

async function startAdd(barcode = '') {
  openEdit(null, { barcode });
  if (!barcode) { setTimeout(() => f('name').focus(), 50); return; }
  if (applyKnownProduct(barcode)) return;

  const status = $('#lookupStatus');
  status.textContent = '商品名を検索しています…';
  const name = await lookupName(barcode);
  // 検索中にユーザーが閉じたり別の商品に切り替えていたら何もしない
  if (!dlg.open || f('barcode').value !== barcode) return;
  if (name && !f('name').value) {
    f('name').value = name;
    status.textContent = '商品データベースから名前を入力しました（違っていたら直してください）';
  } else if (!name) {
    status.textContent = '商品名が見つかりませんでした。入力すると次回から自動で表示されます';
    f('name').focus();
  } else {
    status.textContent = '';
  }
}

// Open Food Facts（無料の商品データベース）で商品名を検索
async function lookupName(code) {
  if (!/^\d{8,14}$/.test(code)) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name_ja,product_name,brands`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.status !== 1 || !data.product) return null;
    const p = data.product;
    const name = (p.product_name_ja || p.product_name || '').trim();
    if (!name) return null;
    const brand = (p.brands || '').split(',')[0].trim();
    return brand && !name.includes(brand) ? `${name}（${brand}）` : name;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

form.addEventListener('submit', e => {
  e.preventDefault();
  const name = f('name').value.trim();
  const purchased = f('purchased').value;
  const expires = f('expires').value;
  let bad = false;
  for (const [el, ok] of [[f('name'), !!name], [f('purchased'), !!purchased], [f('expires'), !!expires]]) {
    if (ok) el.removeAttribute('aria-invalid'); else { el.setAttribute('aria-invalid', 'true'); bad = true; }
  }
  if (bad) { toast('商品名・購入日・期限を入力してください'); return; }

  const data = {
    name,
    barcode: f('barcode').value.trim(),
    purchased,
    expires,
    kind: form.querySelector('input[name="kind"]:checked')?.value || '消費',
    qty: Math.max(1, parseInt(f('qty').value, 10) || 1),
    place: form.querySelector('input[name="place"]:checked')?.value || '冷蔵',
    note: f('note').value.trim(),
  };

  if (editingId) {
    const it = items.find(x => x.id === editingId);
    if (it) Object.assign(it, data);
  } else {
    items.push({ id: newId(), addedAt: new Date().toISOString(), ...data });
  }
  saveItems();

  // バーコードと商品情報を記憶（次回スキャン時に自動入力）
  if (data.barcode) {
    products[data.barcode] = {
      name: data.name, place: data.place, kind: data.kind,
      shelfDays: diffDays(data.expires, data.purchased),
    };
    saveProducts();
  }

  dlg.close();
  render();
  toast(editingId ? '更新しました' : `${data.name} を追加しました`);
});

$('#quick').addEventListener('click', e => {
  const b = e.target.closest('button[data-d]');
  if (!b) return;
  f('expires').value = addDays(f('purchased').value || todayStr(), Number(b.dataset.d));
  f('expires').removeAttribute('aria-invalid');
});

f('barcode').addEventListener('change', () => {
  const code = f('barcode').value.trim();
  if (!editingId && code) applyKnownProduct(code) || (!f('name').value && lookupName(code).then(n => {
    if (n && !f('name').value && f('barcode').value.trim() === code) f('name').value = n;
  }));
});

$('#deleteBtn').addEventListener('click', () => {
  const idx = items.findIndex(x => x.id === editingId);
  if (idx < 0) return;
  const removed = items[idx];
  items.splice(idx, 1);
  saveItems();
  dlg.close();
  render();
  toast(`${removed.name} を削除しました`, { label: '元に戻す', run: () => restore(removed, idx) });
});

/* ========== バーコードスキャン ========== */
const KEY_CAM = 'fs_camera';  // 最後に選んだカメラ
let scanner = null;
let scanHandled = false;
let cameras = null;
let camBusy = false;
const camSelect = $('#camSelect');

// 背面カメラの中から、近くのバーコードに強いものを選ぶ
// iPhone Proの「トリプル／デュアル広角カメラ」は、近づけると自動で接写（超広角）に切り替わる
function pickDefaultCamera(list) {
  const back = list.filter(c => !/前面|front|user|facetime/i.test(c.label));
  const find = re => back.find(c => re.test(c.label));
  return find(/トリプル|triple/i) || find(/デュアル広角|dual wide/i) || find(/デュアル|dual/i) || null;
}

function fillCameraList() {
  camSelect.innerHTML = '<option value="">自動</option>' + cameras.map((c, i) =>
    `<option value="${esc(c.id)}">${esc(c.label || `カメラ ${i + 1}`)}</option>`).join('');
}

async function stopScanner() {
  const s = scanner;
  scanner = null;
  if (s) {
    try { if (s.isScanning) await s.stop(); } catch {}
    try { s.clear(); } catch {}
  }
}

async function startCamera(camId) {
  await stopScanner();
  const F = window.Html5QrcodeSupportedFormats;
  scanner = new Html5Qrcode('reader', {
    verbose: false,
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.QR_CODE],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
  const source = camId ? { deviceId: { exact: camId } } : { facingMode: 'environment' };
  await scanner.start(
    camId || { facingMode: 'environment' },
    {
      fps: 12,
      qrbox: (w, h) => ({
        width: Math.max(120, Math.floor(Math.min(w * 0.85, 340))),
        height: Math.max(80, Math.floor(Math.min(h * 0.35, 170))),
      }),
      // 解像度を上げて細いバーも読みやすくする
      videoConstraints: { ...source, width: { ideal: 1920 }, height: { ideal: 1080 } },
    },
    onScanSuccess,
    () => {}
  );
  // 対応端末ではオートフォーカスを常時オンに
  try {
    const caps = scanner.getRunningTrackCapabilities();
    if (caps && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      await scanner.applyVideoConstraints({ advanced: [{ focusMode: 'continuous' }] });
    }
  } catch {}
}

async function openScanner() {
  if (!window.Html5Qrcode) {
    toast('スキャナーを読み込めませんでした（通信を確認してください）');
    startAdd('');
    return;
  }
  $('#scanView').hidden = false;
  scanHandled = false;
  camBusy = true;

  // カメラ一覧（初回はここでカメラの許可を求められる）
  if (!cameras || !cameras.length) {
    try { cameras = await Html5Qrcode.getCameras(); } catch { cameras = []; }
    fillCameraList();
  }
  let camId = load(KEY_CAM, '');
  if (camId && !cameras.some(c => c.id === camId)) camId = '';
  if (!camId) camId = (pickDefaultCamera(cameras) || {}).id || '';
  camSelect.value = camId;

  try {
    await startCamera(camId);
  } catch {
    // 選んだカメラで失敗したら「自動」でもう一度
    try {
      if (!camId) throw new Error();
      camSelect.value = '';
      await startCamera('');
    } catch {
      camBusy = false;
      await closeScanner();
      toast(IS_IOS
        ? 'カメラを起動できません。設定 → Safari → カメラ を「許可」にしてください'
        : 'カメラを起動できません。アドレスバー左のアイコン → 権限 → カメラ を「許可」にしてください');
      return;
    }
  }
  camBusy = false;
}

camSelect.addEventListener('change', async () => {
  if (camBusy) return;
  camBusy = true;
  const id = camSelect.value;
  save(KEY_CAM, id);
  try {
    await startCamera(id);
  } catch {
    toast('このカメラは使えませんでした。別のカメラを選んでください');
  }
  camBusy = false;
});

async function onScanSuccess(text) {
  if (scanHandled) return;
  scanHandled = true;
  await closeScanner();
  startAdd(String(text).trim());
}

async function closeScanner() {
  await stopScanner();
  $('#scanView').hidden = true;
}

/* ========== メニュー（バックアップなど） ========== */
const menu = $('#menuDialog');

async function exportData() {
  const json = JSON.stringify({ app: 'shokuzai-stock', version: 1, exportedAt: new Date().toISOString(), items, products }, null, 2);
  const filename = `shokuzai-backup-${todayStr()}.json`;
  const blob = new Blob([json], { type: 'application/json' });
  try {
    const file = new File([blob], filename, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: '食材ストックのバックアップ' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.items)) throw new Error('format');
    const valid = data.items.filter(x => x && x.id && x.name && x.purchased && x.expires);
    const replace = confirm(`${valid.length}件の食材が見つかりました。\n\nOK：今のデータを置き換える\nキャンセル：今のデータに追加する`);
    if (replace) {
      items = valid;
    } else {
      const ids = new Set(items.map(x => x.id));
      items.push(...valid.filter(x => !ids.has(x.id)));
    }
    if (data.products && typeof data.products === 'object') products = { ...products, ...data.products };
    saveItems(); saveProducts(); render();
    toast('バックアップを読み込みました');
  } catch {
    toast('読み込めませんでした（ファイル形式を確認してください）');
  }
}

$('#menuBtn').addEventListener('click', () => menu.showModal());
$('#exportBtn').addEventListener('click', () => { menu.close(); exportData(); });
$('#importBtn').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', e => {
  const file = e.target.files[0];
  e.target.value = '';
  menu.close();
  if (file) importData(file);
});
$('#forgetBtn').addEventListener('click', () => {
  if (!confirm('スキャンで覚えた商品名・期限日数をすべて忘れます。よろしいですか？')) return;
  products = {}; saveProducts(); menu.close(); toast('記憶をリセットしました');
});
$('#clearBtn').addEventListener('click', () => {
  if (!items.length) { toast('食材はありません'); return; }
  if (!confirm(`${items.length}件の食材をすべて削除します。元に戻せません。よろしいですか？`)) return;
  items = []; saveItems(); menu.close(); render(); toast('すべて削除しました');
});

/* ========== イベント ========== */
$('#scanFab').addEventListener('click', openScanner);
$('#manualFab').addEventListener('click', () => startAdd(''));
$('#scanClose').addEventListener('click', closeScanner);
$('#scanManual').addEventListener('click', async () => {
  await closeScanner();
  openEdit(null);
  setTimeout(() => f('barcode').focus(), 50);
});

document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
// シートの外側（背景）タップで閉じる
for (const d of [dlg, menu]) {
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
}

$('#filters').addEventListener('click', e => {
  const c = e.target.closest('.chip');
  if (c) setFilter(c.dataset.f);
});
$('#summary').addEventListener('click', e => {
  const b = e.target.closest('[data-jump]');
  if (b) setFilter(b.dataset.jump);
});
$('#search').addEventListener('input', e => { query = e.target.value; render(); });

$('#list').addEventListener('click', e => {
  const use = e.target.closest('[data-use]');
  if (use) { e.stopPropagation(); useOne(use.dataset.use); return; }
  const card = e.target.closest('.card');
  if (card) {
    const it = items.find(x => x.id === card.dataset.id);
    if (it) openEdit(it);
  }
});

// 日付が変わったときのために、アプリに戻ってきたら再描画
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

// まだホーム画面に追加していないときだけ、インストールの案内を表示
(function installHint() {
  const hint = $('#installHint');
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const closed = () => load(KEY_HINT, false);
  $('#installHintClose').addEventListener('click', () => { hint.hidden = true; save(KEY_HINT, true); });

  // iPhone / iPad（Safari）：共有メニューから追加してもらう
  if (IS_IOS && !standalone && !closed()) hint.hidden = false;

  // Android（Chrome など）：ボタン1つでインストールできる
  let deferred = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferred = e;
    if (closed()) return;
    hint.querySelector('span').innerHTML = 'ホーム画面にインストールすると、アプリとして使えます';
    let btn = hint.querySelector('.install-btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.className = 'install-btn';
      btn.textContent = 'インストール';
      hint.insertBefore(btn, $('#installHintClose'));
      btn.addEventListener('click', async () => {
        if (!deferred) return;
        deferred.prompt();
        await deferred.userChoice.catch(() => {});
        deferred = null;
        hint.hidden = true;
      });
    }
    hint.hidden = false;
  });
  window.addEventListener('appinstalled', () => { hint.hidden = true; });
})();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

render();
