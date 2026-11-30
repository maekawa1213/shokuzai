'use strict';

// アプリの版数（index.html の ?v= と sw.js の CACHE と同じ番号にそろえる）
const APP_VERSION = 10;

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
function toast(msg, action, ms) {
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
  toastTimer = setTimeout(() => { el.hidden = true; }, ms || (action ? 5000 : 2500));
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

  updateSuggestCard();
  updatePlanCard();
  updateRegBanner();
  updateKakeiboCard();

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
  f('price').value = d.price || '';
  delete f('price').dataset.unit;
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
  if (p.price && !f('price').value) {
    f('price').value = p.price * (parseInt(f('qty').value, 10) || 1);
    f('price').dataset.unit = p.price;  // 数量を変えたら金額も自動で計算し直す
  }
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
    price: Math.max(0, parseInt(f('price').value, 10) || 0),
  };

  let saved;
  if (editingId) {
    saved = items.find(x => x.id === editingId);
    if (saved) Object.assign(saved, data);
  } else {
    saved = { id: newId(), addedAt: new Date().toISOString(), ...data };
    items.push(saved);
  }
  saveItems();
  if (saved) setItemExpense(saved);

  // バーコードと商品情報を記憶（次回スキャン時に自動入力）
  if (data.barcode) {
    products[data.barcode] = {
      ...(products[data.barcode] || {}),
      name: data.name, place: data.place, kind: data.kind,
      shelfDays: diffDays(data.expires, data.purchased),
      ...(data.price ? { price: Math.round(data.price / data.qty) } : {}),
    };
    saveProducts();
  }

  dlg.close();
  render();
  toast(editingId ? '更新しました' : `${data.name} を追加しました`);
});

f('qty').addEventListener('input', () => {
  const unit = Number(f('price').dataset.unit);
  if (unit) f('price').value = unit * (parseInt(f('qty').value, 10) || 1);
});
f('price').addEventListener('input', () => { delete f('price').dataset.unit; });  // 手で直したら自動計算をやめる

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

async function startCamera(camId, hiRes = true) {
  await stopScanner();
  const F = window.Html5QrcodeSupportedFormats;
  scanner = new Html5Qrcode('reader', {
    verbose: false,
    formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.QR_CODE],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
  const source = camId ? { deviceId: { exact: camId } } : { facingMode: 'environment' };
  const config = {
    fps: 12,
    qrbox: (w, h) => ({
      width: Math.max(120, Math.floor(Math.min(w * 0.85, 340))),
      height: Math.max(80, Math.floor(Math.min(h * 0.35, 170))),
    }),
  };
  // 解像度を上げて細いバーも読みやすくする（失敗したら標準の解像度で再挑戦）
  if (hiRes) config.videoConstraints = { ...source, width: { ideal: 1920 }, height: { ideal: 1080 } };
  await scanner.start(camId || { facingMode: 'environment' }, config, onScanSuccess, () => {});
  // 対応端末ではオートフォーカスを常時オンに
  try {
    const caps = scanner.getRunningTrackCapabilities();
    if (caps && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      await scanner.applyVideoConstraints({ advanced: [{ focusMode: 'continuous' }] });
    }
  } catch {}
}

async function openScanner(mode = 'add') {
  scanMode = mode === 'shop' ? 'shop' : 'add';
  if (!window.Html5Qrcode) {
    toast('スキャナーを読み込めませんでした（通信を確認してください）');
    if (scanMode === 'add') startAdd(''); else await closeScanner();
    return;
  }
  $('#scanView').hidden = false;
  $('#scanManual').hidden = scanMode === 'shop';
  $('#shopPick').hidden = true;
  lastShopCode = '';
  updateScanMsg();
  scanHandled = false;
  camBusy = true;

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.isSecureContext) {
    camBusy = false;
    await closeScanner();
    showCameraError(null);
    return;
  }

  // カメラ一覧（初回はここでカメラの許可を求められる）
  let lastErr = null;
  if (!cameras || !cameras.length) {
    try { cameras = await Html5Qrcode.getCameras(); } catch (e) { cameras = []; lastErr = e; }
    fillCameraList();
    // Androidでは一覧取得で使ったカメラの解放に少し時間がかかる
    await sleep(400);
  }
  let camId = load(KEY_CAM, '');
  if (camId && !cameras.some(c => c.id === camId)) camId = '';
  if (!camId) camId = (pickDefaultCamera(cameras) || {}).id || '';
  camSelect.value = camId;

  // 選んだカメラ → 自動（高解像度）→ 自動（標準解像度）の順に試す
  const attempts = [];
  if (camId) attempts.push([camId, true]);
  attempts.push(['', true], ['', false], ['', false]);
  let ok = false;
  for (const [id, hi] of attempts) {
    if (!scanner && $('#scanView').hidden) break;  // 途中で閉じられた
    try {
      await startCamera(id, hi);
      if ($('#scanView').hidden) { await stopScanner(); camBusy = false; return; }  // 起動中に閉じられた
      if (!id) camSelect.value = '';
      ok = true;
      break;
    } catch (e) {
      lastErr = e;
      if (/NotAllowed|Permission|denied/i.test(errText(e))) break;  // 許可がない場合は再試行しても無駄
      await sleep(700);
    }
  }
  camBusy = false;
  if (!ok) {
    await closeScanner();
    showCameraError(lastErr);
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const errText = e => String((e && (e.name ? `${e.name} ${e.message || ''}` : e)) || '');

function showCameraError(err) {
  const s = errText(err);
  const ua = navigator.userAgent;
  let msg;
  if (/ Line\/|FBAN|FBAV|Instagram|; wv\)/i.test(ua)) {
    msg = 'アプリ内のブラウザではカメラが使えません。右上のメニューから「Chromeで開く」（iPhoneは「Safariで開く」）を選んでください';
  } else if (!navigator.mediaDevices || !window.isSecureContext) {
    msg = 'このブラウザではカメラを使えません。Chrome（iPhoneはSafari）で https:// のURLを開いてください';
  } else if (/NotAllowed|Permission|denied/i.test(s)) {
    msg = IS_IOS
      ? 'カメラが許可されていません。設定 → Safari → カメラ を「許可」にしてください'
      : 'カメラが許可されていません。アドレスバー左のアイコン → 権限 → カメラを許可。だめなら 端末の設定 → アプリ → Chrome → 権限 → カメラ を許可してください';
  } else if (/NotReadable|TrackStart|Could not start|in use|Concurrent/i.test(s)) {
    msg = 'カメラを起動できませんでした。ほかのアプリ（カメラ・ビデオ通話など）を閉じてから、もう一度お試しください';
  } else if (/NotFound|DevicesNotFound|no camera/i.test(s)) {
    msg = 'カメラが見つかりませんでした';
  } else {
    msg = 'カメラを起動できませんでした';
  }
  if (s) msg += `（${s.slice(0, 80)}）`;
  toast(msg, null, 9000);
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
  if (scanMode === 'shop') { handleShopScan(String(text).trim()); return; }
  if (scanHandled) return;
  scanHandled = true;
  await closeScanner();
  startAdd(String(text).trim());
}

async function closeScanner() {
  await stopScanner();
  $('#scanView').hidden = true;
  if (pickResolve) pickResolve(null);
  if (scanMode === 'shop') {
    // 買い物スキャンが終わったら献立画面に戻る
    scanMode = 'add';
    renderPlan();
    planDlg.showModal();
    const sec = $('#shopSection');
    if (sec) sec.scrollIntoView({ block: 'start' });
    updatePlanCard();
  }
}

/* ---- 買い物スキャン（カメラを開いたまま連続で読み取る） ---- */
let scanMode = 'add';
let shopBusy = false;
let lastShopCode = '', lastShopAt = 0;
let msgTimer = null;
let pickResolve = null;

function updateScanMsg(text, ok) {
  const el = $('#scanMsg');
  clearTimeout(msgTimer);
  el.classList.toggle('ok', !!ok);
  if (text) {
    el.textContent = text;
    msgTimer = setTimeout(() => updateScanMsg(), 2500);
    return;
  }
  if (scanMode !== 'shop') { el.textContent = 'バーコードを枠に合わせてください'; return; }
  const checked = (plan && plan.checked) || {};
  const left = computeShop().filter(s => !checked[s.key]);
  el.textContent = left.length
    ? `残り${left.length}品：${left.slice(0, 4).map(s => s.label).join('・')}${left.length > 4 ? '…' : ''}`
    : '買い物リストはすべてチェック済みです 🎉';
}

// 商品が買い物リストのどれか分からないときに選んでもらう
function chooseShopItem(label, remaining) {
  const box = $('#shopPick');
  box.querySelector('p').textContent = `「${label}」は買い物リストのどれですか？`;
  box.querySelector('.pick-list').innerHTML = remaining.map(s =>
    `<button data-key="${esc(s.key)}">${esc(s.label)}</button>`).join('');
  box.hidden = false;
  return new Promise(resolve => {
    pickResolve = key => { pickResolve = null; box.hidden = true; resolve(key); };
  });
}
$('#shopPick').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (b && pickResolve) pickResolve(b.dataset.key || null);
});

async function handleShopScan(code) {
  const now = Date.now();
  if (shopBusy || (code === lastShopCode && now - lastShopAt < 4000)) return;  // 同じ商品の読み直しは無視
  shopBusy = true;
  lastShopCode = code;
  try {
    const checked = (plan && plan.checked) || {};
    const remaining = computeShop().filter(s => !checked[s.key]);

    const known = products[code] || {};
    let name = known.name || '';
    if (!name && /^\d{8,14}$/.test(code)) {
      updateScanMsg('商品を確認しています…');
      name = (await lookupName(code)) || '';
    }
    // 以前「この商品は◯◯」と選んだことがあれば、それを優先
    const keys = known.shopKey ? [known.shopKey] : (name ? ingredientKeys(name) : []);
    let hit = remaining.find(s => s.g.some(k => keys.includes(k)));

    // すでにチェック済みの品をもう1つ買った場合は、選択肢を出さずに記録だけ
    const again = !hit && computeShop().find(s => checked[s.key] && s.g.some(k => keys.includes(k)));
    if (again) {
      recordPurchase(code, name, keys.find(k => again.g.includes(k)) || again.key);
      updateScanMsg(`✓ ${again.label}（追加分）を記録しました`, true);
      return;
    }

    if (!hit && remaining.length) {
      const pickedKey = await chooseShopItem(name || `バーコード ${code}`, remaining);
      if (pickedKey) {
        hit = remaining.find(s => s.key === pickedKey);
        products[code] = { ...known, name: known.name || name || hit.key, shopKey: hit.key };
        saveProducts();
      }
    }
    if (navigator.vibrate) navigator.vibrate(60);
    if (!hit) {
      // リストにない商品も「買った商品」として記録（あとで在庫に登録できる）
      recordPurchase(code, name, keys[0] || '');
      updateScanMsg(`${name || '商品'} を買った商品として記録しました`, true);
      return;
    }
    setShopChecked(hit.key, true, { code, name });
    recordPurchase(code, name || (products[code] || {}).name || hit.key, keys.find(k => hit.g.includes(k)) || hit.key);
    updateScanMsg(`✓ ${hit.label} をチェックしました`, true);
  } finally {
    shopBusy = false;
    lastShopAt = Date.now();
  }
}

/* ========== 料理サジェスト ========== */
// カタカナ→ひらがな、全角→半角にそろえて比較する
const kana = s => String(s || '').normalize('NFKC').toLowerCase()
  .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
const ING = Object.entries(window.INGREDIENTS || {}).map(([k, v]) => ({
  k, a: v.a.map(kana), not: (v.not || []).map(kana),
}));
const RECIPES = window.RECIPES || [];

// 商品名 → 食材の種類（例：「国産 若鶏もも肉」→ 鶏肉）
function ingredientKeys(name) {
  const s = kana(name);
  return ING.filter(i => i.a.some(x => s.includes(x)) && !i.not.some(x => s.includes(x))).map(i => i.k);
}

// 期限が近いほど大きい重み（早く使いたい度）
function urgency(it) {
  const n = daysLeft(it.expires);
  if (n < 0) return 6;   // 賞味期限切れ（消費期限切れは除外済み）
  if (n <= 1) return 5;
  if (n <= SOON_DAYS) return 3.5;
  if (n <= 7) return 1.5;
  return 0.5;
}

// 料理に使ってよい在庫（消費期限切れは除く）を食材の種類ごとにまとめる
function buildStock() {
  const stock = new Map();
  for (const it of items) {
    if (daysLeft(it.expires) < 0 && (it.kind || '消費') === '消費') continue;
    for (const k of ingredientKeys(it.name)) {
      const cur = stock.get(k);
      if (!cur || it.expires < cur.expires) stock.set(k, it);  // いちばん期限が近いものを代表に
    }
  }
  return stock;
}

function suggest(stock) {
  const can = [], almost = [];
  for (const r of RECIPES) {
    const groups = r.need.map(g => Array.isArray(g) ? g : [g]);
    const used = [], missing = [];
    let alt = null;
    for (const g of groups) {
      const have = g.filter(k => stock.has(k)).sort((a, b) => urgency(stock.get(b)) - urgency(stock.get(a)));
      if (have.length) { used.push(have[0]); if (g.length > 1 && !alt) alt = have[0]; }
      else missing.push(g);
    }
    if (!used.length) continue;
    const extra = (r.opt || []).filter(k => stock.has(k) && !used.includes(k));
    const score = used.reduce((s, k) => s + urgency(stock.get(k)), 0) + extra.reduce((s, k) => s + urgency(stock.get(k)) * 0.5, 0);
    const res = { r, used, extra, missing, score, query: alt && !r.n.includes(alt) ? `${r.n} ${alt}` : r.n };
    if (!missing.length) can.push(res);
    else if (missing.length === 1 && groups.length >= 2) almost.push(res);
  }
  const by = (a, b) => b.score - a.score;
  return { can: can.sort(by), almost: almost.sort(by) };
}

let sgCat = '';
let sgFocusKey = '';
const sgTerms = new Set();
const sgDlg = $('#suggestDialog');

function updateSuggestCard() {
  const card = $('#suggestCard');
  if (!RECIPES.length || !items.length) { card.hidden = true; return; }
  const stock = buildStock();
  const { can } = suggest(stock);
  const soonKeys = [...stock.entries()].filter(([, it]) => daysLeft(it.expires) <= SOON_DAYS).map(([k]) => k);
  card.hidden = false;
  $('#suggestTitle').textContent = can.length ? `今ある食材で作れる料理 ${can.length}品` : '料理のヒントを見る';
  $('#suggestSub').textContent = soonKeys.length
    ? `早めに使いたい：${soonKeys.slice(0, 3).join('・')}${soonKeys.length > 3 ? ' ほか' : ''}`
    : '期限の近い食材を使う料理から順に表示します';
}

function ingChip(k, stock) {
  const it = stock.get(k);
  const n = daysLeft(it.expires);
  const cls = n < 0 || n <= 1 ? 'hot' : n <= SOON_DAYS ? 'warm' : '';
  const tag = n < 0 ? '期限切れ' : n === 0 ? '今日まで' : n <= 7 ? `あと${n}日` : '';
  return `<span class="ing ${cls}">${esc(k)}${tag ? `<small>${tag}</small>` : ''}</span>`;
}

function recipeCard(x, stock) {
  const q = encodeURIComponent(x.query);
  return `
    <article class="rc">
      <div class="rc-head"><b>${esc(x.r.n)}</b><span class="rc-cat">${esc(x.r.c === '主食' ? 'ご飯・麺' : x.r.c)}</span></div>
      <div class="rc-row"><span class="rc-lab">使う</span>${x.used.map(k => ingChip(k, stock)).join('')}</div>
      ${x.extra.length ? `<div class="rc-row"><span class="rc-lab">あれば</span>${x.extra.map(k => ingChip(k, stock)).join('')}</div>` : ''}
      ${x.missing.length ? `<div class="rc-row"><span class="rc-lab">買い足し</span>${x.missing.map(g => `<span class="ing miss">${esc(g.join('か'))}</span>`).join('')}</div>` : ''}
      <div class="rc-links">
        <a href="https://cookpad.com/jp/search/${q}" target="_blank" rel="noopener">クックパッド</a>
        <a href="https://www.kurashiru.com/search?query=${q}" target="_blank" rel="noopener">クラシル</a>
      </div>
    </article>`;
}

function renderSuggest() {
  const stock = buildStock();
  if (sgFocusKey && !stock.has(sgFocusKey)) sgFocusKey = '';

  // 早めに使いたい食材（タップでその食材を使う料理だけに絞る）
  const soon = [...stock.entries()].filter(([, it]) => daysLeft(it.expires) <= SOON_DAYS)
    .sort((a, b) => a[1].expires.localeCompare(b[1].expires));
  $('#sgFocus').innerHTML = soon.length ? `
    <h3>早めに使いたい食材</h3>
    <div class="chips wrap">${soon.map(([k, it]) =>
      `<button class="chip focus ${sgFocusKey === k ? 'active' : ''}" data-k="${esc(k)}">${esc(k)}<small>${dueLabel(it)}</small></button>`).join('')}
    </div>` : '';

  const { can, almost } = suggest(stock);
  const pick = arr => arr.filter(x =>
    (!sgCat || x.r.c === sgCat) && (!sgFocusKey || x.used.includes(sgFocusKey) || x.extra.includes(sgFocusKey)));
  const c = pick(can), a = pick(almost).slice(0, 20);

  let html = '';
  if (!stock.size) {
    html = `<div class="empty">料理に使える食材がまだありません。<br>食材を登録すると、作れる料理を提案します。</div>`;
  } else {
    html += `<h3>今ある食材で作れる <span class="count">${c.length}品</span></h3>`;
    html += c.length ? c.map(x => recipeCard(x, stock)).join('') : `<p class="hint sg-empty">条件に合う料理はありません</p>`;
    html += `<h3>あと1品で作れる <span class="count">${a.length}品</span></h3>`;
    html += a.length ? a.map(x => recipeCard(x, stock)).join('') : `<p class="hint sg-empty">条件に合う料理はありません</p>`;
  }
  $('#sgList').innerHTML = html;

  // 自由検索用の食材チップ
  const terms = [];
  const seen = new Set();
  const sorted = items.filter(it => !(daysLeft(it.expires) < 0 && (it.kind || '消費') === '消費'))
    .sort((x, y) => x.expires.localeCompare(y.expires));
  for (const it of sorted) {
    const keys = ingredientKeys(it.name);
    for (const t of (keys.length ? keys : [it.name])) if (!seen.has(t)) { seen.add(t); terms.push(t); }
  }
  for (const t of [...sgTerms]) if (!seen.has(t)) sgTerms.delete(t);
  $('#sgTerms').innerHTML = terms.map(t =>
    `<button class="chip ${sgTerms.has(t) ? 'active' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('') ||
    '<span class="hint">食材がありません</span>';
  updateSearchLinks();
}

function updateSearchLinks() {
  const q = [...sgTerms].join(' ');
  for (const [id, url] of [['#sgCookpad', `https://cookpad.com/jp/search/${encodeURIComponent(q)}`],
                           ['#sgKurashiru', `https://www.kurashiru.com/search?query=${encodeURIComponent(q)}`]]) {
    const a = $(id);
    if (q) { a.href = url; a.removeAttribute('aria-disabled'); }
    else { a.removeAttribute('href'); a.setAttribute('aria-disabled', 'true'); }
  }
}

$('#suggestCard').addEventListener('click', () => {
  sgFocusKey = '';
  renderSuggest();
  sgDlg.showModal();
  sgDlg.querySelector('.sg-body').scrollTop = 0;
});
$('#sgFocus').addEventListener('click', e => {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  sgFocusKey = sgFocusKey === b.dataset.k ? '' : b.dataset.k;
  renderSuggest();
});
$('#sgCats').addEventListener('click', e => {
  const b = e.target.closest('[data-c]');
  if (!b) return;
  sgCat = b.dataset.c;
  document.querySelectorAll('#sgCats .chip').forEach(c => c.classList.toggle('active', c === b));
  renderSuggest();
});
$('#sgTerms').addEventListener('click', e => {
  const b = e.target.closest('[data-t]');
  if (!b) return;
  const t = b.dataset.t;
  if (sgTerms.has(t)) sgTerms.delete(t); else sgTerms.add(t);
  b.classList.toggle('active', sgTerms.has(t));
  updateSearchLinks();
});

/* ========== 1週間の献立 ========== */
const KEY_PLAN = 'fs_plan_v1';
const PLAN_DAYS = 7;
const SLOTS = [['main', '主菜'], ['side', '副菜'], ['soup', '汁物']];
const RECIPE_BY_NAME = new Map(RECIPES.map(r => [r.n, r]));
const slotPool = {
  main: RECIPES.filter(r => r.c === '主菜' || r.c === '主食'),
  side: RECIPES.filter(r => r.c === '副菜'),
  soup: RECIPES.filter(r => r.c === '汁物'),
};
let plan = load(KEY_PLAN, null);
const planDlg = $('#planDialog');

// 食材の種類 → 使える在庫（期限が近い順）
function stockByKey() {
  const m = new Map();
  for (const it of items) {
    if (daysLeft(it.expires) < 0 && (it.kind || '消費') === '消費') continue;
    for (const k of ingredientKeys(it.name)) {
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(it);
    }
  }
  for (const a of m.values()) a.sort((x, y) => x.expires.localeCompare(y.expires));
  return m;
}

// その日に使える在庫（消費期限はその日まで有効なもの。賞味期限は過ぎていても可）
function availOn(sk, k, date) {
  const arr = sk.get(k);
  if (!arr) return null;
  return arr.find(it => it.expires >= date || it.kind === '賞味') || null;
}

function evalRecipe(r, date, sk, bought) {
  const used = [], missing = [];
  for (const g of r.need.map(g => Array.isArray(g) ? g : [g])) {
    const have = g.map(k => [k, availOn(sk, k, date)]).filter(x => x[1])
      .sort((a, b) => a[1].expires.localeCompare(b[1].expires));
    if (have.length) { used.push(have[0][0]); continue; }
    const b = g.find(k => bought.has(k));
    if (b) used.push(b); else missing.push(g);
  }
  const extra = (r.opt || []).filter(k => !used.includes(k) && availOn(sk, k, date));
  return { used, missing, extra };
}

function slotScore(ev, date, sk, usage, bought) {
  let s = 0;
  for (const k of [...ev.used, ...ev.extra]) {
    const w = ev.extra.includes(k) ? 0.5 : 1;
    const it = availOn(sk, k, date);
    if (it) {
      const left = diffDays(it.expires, date);  // その日から見た残り日数
      s += w * (left <= 1 ? 6 : left <= 3 ? 3 : 1.2);
    } else if (bought.has(k)) {
      s += 0.3;
    }
    s -= (usage.get(k) || 0) * 1.5 * w;  // 同じ食材ばかりにならないように
  }
  return s - ev.missing.length * 4;      // 買い足しが多い料理は後回し
}

// 献立の他の枠から「使用回数・買う予定の食材・使用済みの料理」を集める
function planContext(skipDay = -1, skipSlot = '') {
  const sk = stockByKey();
  const ctx = { sk, usage: new Map(), bought: new Set(), usedRecipes: new Set() };
  if (!plan) return ctx;
  plan.days.forEach((d, i) => {
    for (const [slot] of SLOTS) {
      if (i === skipDay && slot === skipSlot) continue;
      const r = RECIPE_BY_NAME.get(d[slot]);
      if (!r) continue;
      ctx.usedRecipes.add(r.n);
      const ev = evalRecipe(r, d.date, sk, ctx.bought);
      for (const k of ev.used) ctx.usage.set(k, (ctx.usage.get(k) || 0) + 1);
      for (const g of ev.missing) ctx.bought.add(g[0]);
    }
  });
  return ctx;
}

function pickFor(slot, date, ctx, exclude = []) {
  let best = null, bestS = -Infinity;
  for (const r of slotPool[slot]) {
    if (exclude.includes(r.n)) continue;
    const repeat = ctx.usedRecipes.has(r.n);
    if (repeat && slot !== 'soup') continue;  // 汁物（味噌汁など）だけは繰り返しOK
    const ev = evalRecipe(r, date, ctx.sk, ctx.bought);
    if (ev.missing.length > 2) continue;
    const s = slotScore(ev, date, ctx.sk, ctx.usage, ctx.bought) + Math.random() * 1.5 - (repeat ? 2.5 : 0);
    if (s > bestS) { bestS = s; best = { r, ev }; }
  }
  if (!best) return '';
  ctx.usedRecipes.add(best.r.n);
  for (const k of best.ev.used) ctx.usage.set(k, (ctx.usage.get(k) || 0) + 1);
  for (const g of best.ev.missing) ctx.bought.add(g[0]);
  return best.r.n;
}

function generatePlan() {
  plan = { start: todayStr(), days: [] };
  const ctx = planContext();
  for (let i = 0; i < PLAN_DAYS; i++) {
    const day = { date: addDays(plan.start, i) };
    for (const [slot] of SLOTS) day[slot] = pickFor(slot, day.date, ctx);
    plan.days.push(day);
  }
  save(KEY_PLAN, plan);
}

function rerollSlot(i, slot) {
  const d = plan.days[i];
  const ctx = planContext(i, slot);
  const prev = d[slot];
  d.tried = d.tried || {};
  const tried = (d.tried[slot] = [...new Set([...(d.tried[slot] || []), prev])]);
  let next = pickFor(slot, d.date, ctx, tried);
  if (!next) { d.tried[slot] = [prev]; next = pickFor(slot, d.date, planContext(i, slot), [prev]); }  // 候補が尽きたら一巡
  d[slot] = next || prev;
  save(KEY_PLAN, plan);
}

const hasActivePlan = () => plan && plan.days.some(d => d.date >= todayStr());

function updatePlanCard() {
  const card = $('#planCard');
  if (!RECIPES.length || !items.length) { card.hidden = true; return; }
  card.hidden = false;
  const today = hasActivePlan() && plan.days.find(d => d.date === todayStr());
  $('#planSub').textContent = today && today.main
    ? `今日の夕食：${[today.main, today.side, today.soup].filter(Boolean).join('・')}`
    : '在庫と期限から、7日分の夕食を自動で組み立てます';
}

function dayLabel(date) {
  const n = diffDays(date, todayStr());
  return `${jpDate(date)}${n === 0 ? ' 今日' : n === 1 ? ' 明日' : ''}`;
}

function renderPlan() {
  const body = $('#planBody');
  if (!hasActivePlan()) {
    body.innerHTML = `
      <div class="empty">
        <b>献立はまだありません</b>
        在庫と期限をもとに、7日分の夕食<br>（主菜・副菜・汁物）を自動で作ります。
        <div><button class="plan-make" id="planMake">献立を作る</button></div>
      </div>`;
    $('#planRegen').hidden = true;
    return;
  }
  $('#planRegen').hidden = false;
  const sk = stockByKey();
  const bought = new Set();
  const shop = new Map();
  let html = '<p class="hint plan-hint">期限が近い食材を、切れる前の日に使うように組んでいます。🔄で入れ替えできます。</p>';

  plan.days.forEach((d, i) => {
    if (d.date < todayStr()) return;
    html += `<section class="pd"><h3>${dayLabel(d.date)}</h3>`;
    for (const [slot, label] of SLOTS) {
      const r = RECIPE_BY_NAME.get(d[slot]);
      let chips = '', name = '—';
      if (r) {
        const ev = evalRecipe(r, d.date, sk, bought);
        for (const g of ev.missing) {
          if (!shop.has(g[0])) shop.set(g[0], { label: g.join('か'), date: d.date });
          bought.add(g[0]);
        }
        chips = [...ev.used, ...ev.extra].map(k => {
          const it = availOn(sk, k, d.date);
          if (!it) return `<span class="ing buy">${esc(k)}<small>買う</small></span>`;
          const left = diffDays(it.expires, d.date);
          const cls = left <= 1 ? 'hot' : left <= SOON_DAYS ? 'warm' : '';
          return `<span class="ing ${cls}">${esc(k)}</span>`;
        }).join('') + ev.missing.map(g => `<span class="ing buy">${esc(g.join('か'))}<small>買う</small></span>`).join('');
        name = `<a href="https://cookpad.com/jp/search/${encodeURIComponent(r.n)}" target="_blank" rel="noopener">${esc(r.n)}</a>`;
      }
      html += `
        <div class="slot">
          <span class="slot-lab">${label}</span>
          <div class="slot-main"><div class="slot-name">${name}</div><div class="slot-ings">${chips}</div></div>
          <button class="reroll" data-day="${i}" data-slot="${slot}" aria-label="${label}を入れ替え">🔄</button>
        </div>`;
    }
    html += '</section>';
  });

  const list = computeShop();
  const checked = plan.checked || {};
  const left = list.filter(s => !checked[s.key]);
  html += `<section class="shop" id="shopSection"><h3>買い物リスト <span class="count">残り${left.length} / ${list.length}品</span></h3>`;
  html += list.length
    ? `<ul>${list.map(s => {
        const done = !!checked[s.key];
        return `<li class="${done ? 'done' : ''}">
          <button class="shop-check" data-key="${esc(s.key)}" aria-pressed="${done}">
            <span class="box">${done ? '✓' : ''}</span><span class="lab">${esc(s.label)}</span>
          </button>
          <small>${done ? '購入済み' : `${jpDate(s.date)}までに`}</small>
        </li>`;
      }).join('')}</ul>
       <div class="shop-btns">
         <button class="plan-make" id="shopScan">スキャンしてチェック</button>
         <button class="plan-make sub" id="shopCopy">コピー</button>
       </div>
       <p class="hint">お店でカゴに入れた商品のバーコードを読むと、リストに自動でチェックが入ります。</p>`
    : '<p class="hint">今の在庫で全部作れます</p>';
  if (purchases.length) {
    html += `<button class="plan-make reg-open" data-reg-open>🛍️ 買った商品 ${purchases.length}点を在庫に登録</button>`;
  }
  html += '</section><p class="hint sg-note">料理名をタップするとクックパッドでレシピを検索します。調味料・お米などはあるものとして扱っています。</p>';
  body.innerHTML = html;
  body._shopText = left.length
    ? '買い物リスト\n' + left.map(s => `・${s.label}（${jpDate(s.date)}までに）`).join('\n') : '';
}

// 献立から買い物リストを作る（その日に在庫がない食材。一度買う予定にした食材は以降の日も使える）
function computeShop() {
  if (!hasActivePlan()) return [];
  const sk = stockByKey();
  const bought = new Set();
  const shop = new Map();
  for (const d of plan.days) {
    if (d.date < todayStr()) continue;
    for (const [slot] of SLOTS) {
      const r = RECIPE_BY_NAME.get(d[slot]);
      if (!r) continue;
      for (const g of evalRecipe(r, d.date, sk, bought).missing) {
        if (!shop.has(g[0])) shop.set(g[0], { key: g[0], g, label: g.join('か'), date: d.date });
        bought.add(g[0]);
      }
    }
  }
  // 「牛肉か豚肉」と「豚肉」のように重なる行は、具体的な方（豚肉）にまとめる
  const list = [...shop.values()];
  for (const s of list.filter(x => x.g.length > 1)) {
    const t = list.find(x => x.g.length === 1 && s.g.includes(x.key));
    if (t) {
      if (s.date < t.date) t.date = s.date;
      list.splice(list.indexOf(s), 1);
    }
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

function setShopChecked(key, on, info = {}) {
  plan.checked = plan.checked || {};
  if (on) plan.checked[key] = { at: new Date().toISOString(), ...info };
  else delete plan.checked[key];
  save(KEY_PLAN, plan);
}

async function copyShopList() {
  const text = $('#planBody')._shopText;
  if (!text) return;
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('買い物リストをコピーしました'); }
  catch { toast('コピーできませんでした'); }
}

$('#planCard').addEventListener('click', () => {
  renderPlan();
  planDlg.showModal();
  $('#planBody').scrollTop = 0;
});
$('#planRegen').addEventListener('click', () => {
  if (!confirm('今の献立を作り直します。よろしいですか？')) return;
  generatePlan(); renderPlan(); updatePlanCard();
  $('#planBody').scrollTop = 0;
});
$('#planBody').addEventListener('click', e => {
  if (e.target.closest('#planMake')) { generatePlan(); renderPlan(); updatePlanCard(); return; }
  if (e.target.closest('#shopCopy')) { copyShopList(); return; }
  if (e.target.closest('#shopScan')) { planDlg.close(); openScanner('shop'); return; }
  const chk = e.target.closest('.shop-check');
  if (chk) {
    const top = $('#planBody').scrollTop;
    const key = chk.dataset.key;
    setShopChecked(key, !(plan.checked && plan.checked[key]));
    renderPlan();
    $('#planBody').scrollTop = top;
    return;
  }
  const b = e.target.closest('.reroll');
  if (b) {
    const top = $('#planBody').scrollTop;
    rerollSlot(Number(b.dataset.day), b.dataset.slot);
    renderPlan(); updatePlanCard();
    $('#planBody').scrollTop = top;
  }
});

/* ========== 買った商品 → 在庫にまとめて登録 ========== */
const KEY_PURCH = 'fs_purchases_v1';
let purchases = load(KEY_PURCH, []);
const regDlg = $('#regDialog');

// 食材ごとの期限の目安（日数・保存場所・期限の種類）。あくまで仮入力用
const SHELF = {
  '鶏肉': [2, '冷蔵', '消費'], '豚肉': [3, '冷蔵', '消費'], '牛肉': [3, '冷蔵', '消費'], 'ひき肉': [2, '冷蔵', '消費'],
  'ベーコン': [14, '冷蔵', '賞味'], 'ハム': [10, '冷蔵', '賞味'], 'ソーセージ': [14, '冷蔵', '賞味'],
  '鮭': [2, '冷蔵', '消費'], 'さば': [2, '冷蔵', '消費'], 'えび': [2, '冷蔵', '消費'], 'ツナ': [365, '常温', '賞味'],
  '卵': [14, '冷蔵', '賞味'], '牛乳': [7, '冷蔵', '賞味'], 'チーズ': [30, '冷蔵', '賞味'],
  '豆腐': [5, '冷蔵', '消費'], '油揚げ': [5, '冷蔵', '消費'], '厚揚げ': [4, '冷蔵', '消費'], '納豆': [7, '冷蔵', '賞味'],
  '玉ねぎ': [30, '常温', '賞味'], 'ねぎ': [7, '冷蔵', '賞味'], 'にんじん': [14, '冷蔵', '賞味'], 'じゃがいも': [30, '常温', '賞味'],
  'キャベツ': [10, '冷蔵', '賞味'], '白菜': [10, '冷蔵', '賞味'], 'もやし': [2, '冷蔵', '消費'], 'ほうれん草': [3, '冷蔵', '賞味'],
  '小松菜': [3, '冷蔵', '賞味'], 'ニラ': [3, '冷蔵', '賞味'], '大根': [10, '冷蔵', '賞味'], 'きゅうり': [5, '冷蔵', '賞味'],
  'トマト': [5, '冷蔵', '賞味'], 'なす': [5, '冷蔵', '賞味'], 'ピーマン': [7, '冷蔵', '賞味'], 'ブロッコリー': [5, '冷蔵', '賞味'],
  'かぼちゃ': [30, '常温', '賞味'], 'ごぼう': [14, '冷蔵', '賞味'], 'れんこん': [7, '冷蔵', '賞味'], 'きのこ': [5, '冷蔵', '賞味'],
  'わかめ': [30, '常温', '賞味'], 'キムチ': [14, '冷蔵', '賞味'], 'うどん': [5, '冷蔵', '賞味'], '中華麺': [5, '冷蔵', '賞味'],
  'そば': [5, '冷蔵', '賞味'], 'パスタ': [365, '常温', '賞味'], 'パン': [4, '常温', '賞味'],
};

function savePurchases() { save(KEY_PURCH, purchases); }

function recordPurchase(code, name, key) {
  const ex = purchases.find(p => p.code === code);
  if (ex) {
    ex.qty = (ex.qty || 1) + 1;  // 同じ商品をもう1つ
    if (key && !ex.key) ex.key = key;
    if (name && !ex.name) ex.name = name;
  } else {
    purchases.push({ id: newId(), code, name: name || '', key: key || '', qty: 1, at: todayStr() });
  }
  savePurchases();
  updateRegBanner();
}

// 登録画面の仮入力（前回の登録内容 → 食材ごとの目安 の順）
function regDefaults(p) {
  const known = products[p.code] || {};
  const name = p.name || known.name || p.key || '';
  const keys = p.key ? [p.key] : ingredientKeys(name);
  const def = SHELF[keys[0]];
  const purchased = p.at || todayStr();
  let expires = '', note = '';
  if (known.shelfDays != null) { expires = addDays(purchased, known.shelfDays); note = '前回と同じ日数で仮入力'; }
  else if (def) { expires = addDays(purchased, def[0]); note = '目安の期限です。パッケージの表示に合わせてください'; }
  else note = '期限を入力してください';
  return {
    name, purchased, expires, note,
    unitPrice: known.price || 0,
    place: known.place || (def ? def[1] : '冷蔵'),
    kind: known.kind || (def ? def[2] : '消費'),
  };
}

function updateRegBanner() {
  const b = $('#regBanner');
  b.hidden = !purchases.length;
  $('#regCount').textContent = `${purchases.reduce((s, p) => s + (p.qty || 1), 0)}点`;
}

function openRegister() {
  if (!purchases.length) { toast('登録待ちの商品はありません'); return; }
  $('#regBody').innerHTML = `
    <p class="hint plan-hint">お店でスキャンした商品です。期限を確認して「登録」を押してください。</p>
    ${purchases.map(p => {
      const d = regDefaults(p);
      return `
      <div class="reg" data-id="${esc(p.id)}">
        <label class="reg-on"><input type="checkbox" checked aria-label="登録する"><span class="box">✓</span></label>
        <div class="reg-main">
          <input class="reg-name" value="${esc(d.name)}" placeholder="商品名" autocomplete="off">
          <div class="reg-row">
            <label><span>期限</span><input type="date" class="reg-exp" value="${esc(d.expires)}"></label>
            <label><span>場所</span><select class="reg-place">${['冷蔵', '冷凍', '常温'].map(x =>
              `<option ${x === d.place ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
            <label><span>数量</span><input type="number" class="reg-qty" min="1" value="${p.qty || 1}" inputmode="numeric"></label>
          </div>
          <label class="reg-price"><span>金額</span><input type="number" class="reg-yen" min="0" inputmode="numeric"
            value="${d.unitPrice ? d.unitPrice * (p.qty || 1) : ''}" placeholder="任意（家計簿に記録）"><span>円</span></label>
          <small class="hint">${esc(d.note)}</small>
        </div>
        <button class="reg-del" aria-label="記録から削除">✕</button>
      </div>`;
    }).join('')}`;
  regDlg.showModal();
}

function saveRegister() {
  const rows = [...document.querySelectorAll('#regBody .reg')];
  const targets = rows.filter(r => r.querySelector('.reg-on input').checked);
  if (!targets.length) { toast('登録する商品にチェックを入れてください'); return; }
  let bad = false;
  for (const r of targets) {
    for (const sel of ['.reg-name', '.reg-exp']) {
      const el = r.querySelector(sel);
      if (el.value.trim()) el.removeAttribute('aria-invalid'); else { el.setAttribute('aria-invalid', 'true'); bad = true; }
    }
  }
  if (bad) { toast('商品名と期限を入力してください'); return; }

  const done = new Set();
  for (const r of targets) {
    const p = purchases.find(x => x.id === r.dataset.id);
    if (!p) continue;
    const d = regDefaults(p);
    const item = {
      id: newId(), addedAt: new Date().toISOString(),
      name: r.querySelector('.reg-name').value.trim(),
      barcode: /^\d{8,14}$/.test(p.code) ? p.code : '',
      purchased: d.purchased,
      expires: r.querySelector('.reg-exp').value,
      kind: d.kind,
      qty: Math.max(1, parseInt(r.querySelector('.reg-qty').value, 10) || 1),
      place: r.querySelector('.reg-place').value,
      note: '',
      price: Math.max(0, parseInt(r.querySelector('.reg-yen').value, 10) || 0),
    };
    items.push(item);
    setItemExpense(item);
    if (item.barcode) {
      products[item.barcode] = {
        ...(products[item.barcode] || {}), name: item.name, place: item.place, kind: item.kind,
        shelfDays: diffDays(item.expires, item.purchased),
        ...(item.price ? { price: Math.round(item.price / item.qty) } : {}),
      };
    }
    done.add(p.id);
  }
  purchases = purchases.filter(p => !done.has(p.id));
  saveItems(); saveProducts(); savePurchases();
  regDlg.close();
  render();
  if (planDlg.open) renderPlan();
  toast(`${done.size}品を在庫に登録しました`);
}

$('#regBanner').addEventListener('click', openRegister);
$('#regSave').addEventListener('click', saveRegister);
$('#regBody').addEventListener('click', e => {
  const del = e.target.closest('.reg-del');
  if (!del) return;
  const row = del.closest('.reg');
  const p = purchases.find(x => x.id === row.dataset.id);
  if (!p || !confirm(`「${row.querySelector('.reg-name').value || '商品'}」を記録から削除しますか？`)) return;
  purchases = purchases.filter(x => x !== p);
  savePurchases(); updateRegBanner();
  row.remove();
  if (planDlg.open) renderPlan();
  if (!purchases.length) regDlg.close();
});
$('#planBody').addEventListener('click', e => { if (e.target.closest('[data-reg-open]')) openRegister(); });

/* ========== 食費の家計簿 ========== */
const KEY_LEDGER = 'fs_ledger_v1';
let ledger = load(KEY_LEDGER, []);  // { id, date, amount, note, itemId? }
const saveLedger = () => save(KEY_LEDGER, ledger);
const kbDlg = $('#kakeiboDialog');
let kbMonth = todayStr().slice(0, 7);
let kbFormOpen = false;

const yen = n => `¥${Math.round(n).toLocaleString('ja-JP')}`;
const ym = s => s.slice(0, 7);
function addMonths(m, n) { const [y, mo] = m.split('-').map(Number); return fmt(new Date(y, mo - 1 + n, 1)).slice(0, 7); }
function monthEnd(m) { const [y, mo] = m.split('-').map(Number); return fmt(new Date(y, mo, 0)); }
function monthLabel(m) { const [y, mo] = m.split('-').map(Number); return `${y}年${mo}月`; }
function weekStart(s) { const d = parse(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return fmt(d); }  // 月曜始まり
const sumBetween = (from, to) => ledger.reduce((s, e) => (e.date >= from && e.date <= to ? s + e.amount : s), 0);

// 在庫の商品に入れた金額を家計簿に反映（商品1つにつき1件）
function setItemExpense(item) {
  const idx = ledger.findIndex(e => e.itemId === item.id);
  if (item.price > 0) {
    const e = { id: idx >= 0 ? ledger[idx].id : newId(), date: item.purchased, amount: item.price, note: item.name, itemId: item.id };
    if (idx >= 0) ledger[idx] = e; else ledger.push(e);
  } else if (idx >= 0) {
    ledger.splice(idx, 1);
  }
  saveLedger();
}

function pctText(cur, prev) {
  if (!prev) return '';
  const p = Math.round((cur - prev) / prev * 100);
  return `${p > 0 ? '+' : ''}${p}%`;
}
function diffHtml(cur, prev) {
  if (!prev && !cur) return '<span class="kb-diff">—</span>';
  if (!prev) return '<span class="kb-diff">比較データなし</span>';
  const d = cur - prev;
  const cls = d > 0 ? 'up' : d < 0 ? 'down' : '';
  const arrow = d > 0 ? '▲' : d < 0 ? '▼' : '±';
  return `<span class="kb-diff ${cls}">${arrow} ${yen(Math.abs(d))}（${pctText(cur, prev)}）</span>`;
}

function updateKakeiboCard() {
  $('#kakeiboCard').hidden = false;  // 動く準備ができてから表示
  const today = todayStr();
  const m = ym(today);
  const cur = sumBetween(`${m}-01`, today);
  const pm = addMonths(m, -1);
  const sameDay = addDays(`${pm}-01`, Math.min(parse(today).getDate(), parse(monthEnd(pm)).getDate()) - 1);
  const prev = sumBetween(`${pm}-01`, sameDay);
  const week = sumBetween(weekStart(today), today);
  $('#kbCardTitle').textContent = `今月の食費 ${yen(cur)}`;
  $('#kbCardSub').textContent = ledger.length
    ? `今週 ${yen(week)}${prev ? `・先月の同じ時期より ${pctText(cur, prev)}` : ''}`
    : '在庫登録時の金額やレシートの合計を記録できます';
}

// 1本の横棒：ラベル｜棒｜金額（金額は常に文字で表示）
function barRow(label, amount, max, opts = {}) {
  const w = max > 0 ? Math.max(amount > 0 ? 2 : 0, Math.round(amount / max * 100)) : 0;
  return `
    <div class="kb-bar ${opts.current ? 'current' : ''}" title="${esc(label)}：${yen(amount)}">
      <span class="kb-bar-lab">${esc(label)}${opts.tag ? `<small>${esc(opts.tag)}</small>` : ''}</span>
      <span class="kb-bar-track"><span class="kb-bar-fill" style="width:${w}%"></span></span>
      <span class="kb-bar-val">${yen(amount)}</span>
    </div>`;
}

function renderKakeibo() {
  const today = todayStr();
  const m = kbMonth;
  const isCur = m === ym(today);
  const start = `${m}-01`, end = monthEnd(m);
  const until = isCur ? today : end;            // 今月は今日まで
  const total = sumBetween(start, end);
  const pm = addMonths(m, -1);
  const prevTotal = sumBetween(`${pm}-01`, monthEnd(pm));
  const daysSoFar = parse(until).getDate();
  const weeklyAvg = total / Math.max(1, daysSoFar / 7);  // 1週間未満は割り増ししない

  let html = `
    <div class="kb-nav">
      <button class="icon-btn" data-kb-month="-1" aria-label="前の月">‹</button>
      <b>${monthLabel(m)}</b>
      <button class="icon-btn" data-kb-month="1" aria-label="次の月" ${isCur ? 'disabled' : ''}>›</button>
    </div>
    <section class="kb-hero">
      <span class="kb-hero-lab">${isCur ? '今月の合計（今日まで）' : '月の合計'}</span>
      <b class="kb-hero-num">${yen(total)}</b>
      <div class="kb-compare">`;
  if (isCur) {
    const sameDay = addDays(`${pm}-01`, Math.min(daysSoFar, parse(monthEnd(pm)).getDate()) - 1);
    const prevSame = sumBetween(`${pm}-01`, sameDay);
    html += `<div><span>先月の同じ日まで ${yen(prevSame)}</span>${diffHtml(total, prevSame)}</div>`;
  }
  html += `<div><span>先月の合計 ${yen(prevTotal)}</span>${diffHtml(total, prevTotal)}</div>
      </div>
      <div class="kb-sub">週平均 <b>${yen(weeklyAvg || 0)}</b>${isCur ? '（今日までの日数で計算）' : ''}</div>
    </section>`;

  // 週ごと（月曜始まり。月をまたぐ週は、その月の日だけを集計）
  const weeks = [];
  for (let w = weekStart(start); w <= end; w = addDays(w, 7)) {
    const from = w < start ? start : w;
    const we = addDays(w, 6);
    const to = we > end ? end : we;
    weeks.push({ from, to, amount: sumBetween(from, to), current: isCur && today >= from && today <= to, future: from > today });
  }
  const wMax = Math.max(...weeks.map(x => x.amount), 1);
  html += `<h3>週ごとの食材購入費</h3><div class="kb-bars">${weeks.map(x => {
    const md = `${parse(x.from).getMonth() + 1}/${parse(x.from).getDate()}`;
    const lab = x.from === x.to ? md : `${md}〜${parse(x.to).getDate()}日`;
    return x.future ? '' : barRow(lab, x.amount, wMax, { current: x.current, tag: x.current ? '今週' : '' });
  }).join('')}</div>`;

  // 過去6か月
  const months = [];
  for (let i = 5; i >= 0; i--) { const mm = addMonths(m, -i); months.push({ m: mm, amount: sumBetween(`${mm}-01`, monthEnd(mm)) }); }
  const mMax = Math.max(...months.map(x => x.amount), 1);
  html += `<h3>月ごとの推移</h3><div class="kb-bars">${months.map(x =>
    barRow(`${Number(x.m.slice(5))}月`, x.amount, mMax, { current: x.m === m })).join('')}</div>`;

  // 記録の一覧と手入力
  const list = ledger.filter(e => e.date >= start && e.date <= end).sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);
  html += `<h3>${Number(m.slice(5))}月の記録 <span class="count">${list.length}件</span></h3>`;
  html += kbFormOpen ? `
    <form class="kb-form" id="kbForm">
      <div class="row">
        <label class="field"><span>日付</span><input type="date" name="date" value="${isCur ? today : end}" required></label>
        <label class="field"><span>金額（円）</span><input type="number" name="amount" min="1" inputmode="numeric" required placeholder="例：3480"></label>
      </div>
      <label class="field"><span>メモ</span><input name="note" placeholder="例：〇〇スーパー" autocomplete="off"></label>
      <div class="shop-btns">
        <button type="button" class="plan-make sub" data-kb-cancel>やめる</button>
        <button type="submit" class="plan-make">記録する</button>
      </div>
    </form>` : `<button class="plan-make" data-kb-add>＋ レシートの金額を記録</button>`;
  html += list.length ? `<ul class="kb-list">${list.map(e => `
      <li>
        <span class="kb-date">${jpDate(e.date)}</span>
        <span class="kb-note">${esc(e.note || (e.itemId ? '商品' : 'レシート'))}${e.itemId ? '<small>在庫から</small>' : ''}</span>
        <button class="kb-amt" data-kb-edit="${esc(e.id)}">${yen(e.amount)}</button>
        <button class="reg-del" data-kb-del="${esc(e.id)}" aria-label="削除">✕</button>
      </li>`).join('')}</ul>`
    : '<p class="hint">この月の記録はまだありません。</p>';
  html += '<p class="hint sg-note">商品ごとの金額とレシートの合計を両方入れると、同じ買い物が二重に計上されます。どちらか一方で記録してください。金額をタップすると修正できます。</p>';
  $('#kbBody').innerHTML = html;
}

$('#kakeiboCard').addEventListener('click', () => {
  kbMonth = ym(todayStr());
  kbFormOpen = false;
  renderKakeibo();
  kbDlg.showModal();
  $('#kbBody').scrollTop = 0;
});
$('#kbBody').addEventListener('click', e => {
  const nav = e.target.closest('[data-kb-month]');
  if (nav) { kbMonth = addMonths(kbMonth, Number(nav.dataset.kbMonth)); kbFormOpen = false; renderKakeibo(); return; }
  if (e.target.closest('[data-kb-add]')) {
    kbFormOpen = true; renderKakeibo();
    const amt = $('#kbForm [name=amount]'); amt.focus(); amt.scrollIntoView({ block: 'center' });
    return;
  }
  if (e.target.closest('[data-kb-cancel]')) { kbFormOpen = false; renderKakeibo(); return; }
  const ed = e.target.closest('[data-kb-edit]');
  if (ed) {
    const x = ledger.find(v => v.id === ed.dataset.kbEdit);
    if (!x) return;
    const v = prompt(`「${x.note || '記録'}」の金額（円）`, x.amount);
    if (v === null) return;
    const n = parseInt(String(v).replace(/[^\d]/g, ''), 10);
    if (!n) { toast('金額を数字で入力してください'); return; }
    x.amount = n;
    if (x.itemId) { const it = items.find(i => i.id === x.itemId); if (it) { it.price = n; saveItems(); } }
    saveLedger(); renderKakeibo(); updateKakeiboCard();
    return;
  }
  const del = e.target.closest('[data-kb-del]');
  if (del) {
    const x = ledger.find(v => v.id === del.dataset.kbDel);
    if (!x || !confirm(`${jpDate(x.date)}「${x.note || '記録'}」${yen(x.amount)} を削除しますか？`)) return;
    ledger = ledger.filter(v => v !== x);
    if (x.itemId) { const it = items.find(i => i.id === x.itemId); if (it) { it.price = 0; saveItems(); } }
    saveLedger(); renderKakeibo(); updateKakeiboCard();
  }
});
$('#kbBody').addEventListener('submit', e => {
  e.preventDefault();
  const fm = e.target;
  const amount = parseInt(fm.amount.value, 10);
  if (!fm.date.value || !(amount > 0)) { toast('日付と金額を入力してください'); return; }
  ledger.push({ id: newId(), date: fm.date.value, amount, note: fm.note.value.trim() || 'レシート' });
  saveLedger();
  kbFormOpen = false;
  kbMonth = ym(fm.date.value);
  renderKakeibo(); updateKakeiboCard();
  toast(`${yen(amount)} を記録しました`);
});

/* ========== メニュー（バックアップなど） ========== */
const menu = $('#menuDialog');

async function exportData() {
  const json = JSON.stringify({
    app: 'shokuzai-stock', version: 2, exportedAt: new Date().toISOString(),
    items, products, ledger, purchases, plan,
  }, null, 2);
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
    const vLedger = Array.isArray(data.ledger) ? data.ledger.filter(x => x && x.id && x.date && x.amount > 0) : [];
    const vPurch = Array.isArray(data.purchases) ? data.purchases.filter(x => x && x.id && x.code) : [];
    const mergeById = (cur, add) => { const ids = new Set(cur.map(x => x.id)); return [...cur, ...add.filter(x => !ids.has(x.id))]; };
    if (replace) {
      items = valid;
      ledger = vLedger;
      purchases = vPurch;
      if (data.plan && Array.isArray(data.plan.days)) { plan = data.plan; save(KEY_PLAN, plan); }
    } else {
      items = mergeById(items, valid);
      ledger = mergeById(ledger, vLedger);
      purchases = mergeById(purchases, vPurch);
    }
    if (data.products && typeof data.products === 'object') products = { ...products, ...data.products };
    saveItems(); saveProducts(); saveLedger(); savePurchases(); render();
    toast('バックアップを読み込みました');
  } catch {
    toast('読み込めませんでした（ファイル形式を確認してください）');
  }
}

$('#menuBtn').addEventListener('click', () => {
  $('#appVersion').textContent = `アプリのバージョン：${APP_VERSION}`;
  menu.showModal();
});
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
$('#scanFab').addEventListener('click', () => openScanner('add'));
$('#manualFab').addEventListener('click', () => startAdd(''));
$('#scanClose').addEventListener('click', closeScanner);
$('#scanManual').addEventListener('click', async () => {
  await closeScanner();
  openEdit(null);
  setTimeout(() => f('barcode').focus(), 50);
});

document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
// シートの外側（背景）タップで閉じる
for (const d of [dlg, menu, sgDlg, planDlg, regDlg, kbDlg]) {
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
