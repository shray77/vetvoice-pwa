/* VetVoice PWA — приложение: состояние, экраны, голосовой цикл, персистентность. */
'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = VV.esc, norm = VV.norm;

  /* ---------- состояние ---------- */
  const store = {
    get(k, d) { try { const v = localStorage.getItem('vv_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('vv_' + k, JSON.stringify(v)); } catch {} },
  };
  const state = {
    animal: store.get('animal', null),
    weight: 0, herd: 1,
    gender: store.get('gender', 'male'),
    pregnancy: store.get('pregnancy', 'notPregnant'),
    ageMonths: store.get('ageMonths', 12),
    dosePick: 'mid',
    drug: null,
    result: null,
    favorites: new Set(store.get('favorites', [])),
    history: store.get('history', []),
    autoSpeak: store.get('autoSpeak', true),
  };

  /* ---------- загрузка данных ---------- */
  async function loadJson(url, cacheName) {
    const cached = cacheName && await caches.match(url).catch(() => null);
    if (cached) return cached.json();
    const r = await fetch(url);
    const j = await r.json();
    if (cacheName && window.caches) {
      const c = await caches.open(cacheName).catch(() => null);
      if (c) c.put(url, new Response(JSON.stringify(j), { headers: { 'Content-Type': 'application/json' } }));
    }
    return j;
  }
  async function boot() {
    const index = await loadJson('data/index.json', 'vv-core');
    const animals = await loadJson('data/animals.json', 'vv-core');
    VV.S.index = index;
    VV.S.animals = animals.animals;
    VV.S.byId = new Map();
    // drugs.json грузим в фоне: расчёт доступен после его прихода, поиск — сразу.
    loadJson('data/drugs.json', 'vv-core').then((drugs) => {
      for (const d of drugs) VV.S.byId.set(d.id, d);
      VV.S.drugs = drugs;
      for (const f of ['mia_classes', 'mia_drugs', 'withdrawal', 'interactions', 'side_effects', 'diseases', 'emergency', 'antidotes', 'fluid', 'protocols', 'dose_adjustments'])
        loadJson(`data/${f}.json`, 'vv-ref').then((j) => (VV.S.db[f] = j)).catch(() => {});
      toast(`База загружена: ${drugs.length} препаратов`);
      if (state.drug) selectDrug(state.drug.id);
    }).catch(() => toast('Не удалось загрузить базу препаратов'));
    renderAnimalChips();
    if (state.animal) syncAnimalChips();
    $('#inp-weight').value = store.get('weight', '');
    $('#inp-herd').value = store.get('herd', 1);
    onWeight();
    onHerd();
  }

  /* ---------- утилиты UI ---------- */
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }
  const haptic = (p = 10) => navigator.vibrate?.(p);

  /* ---------- вид животного ---------- */
  // Контурные SVG вида (assets/icons/animals), id животного -> имя файла.
  const ANIMAL_ICON = {
    dog: 'dog', cat: 'cat', cattle: 'cattle', sheep: 'sheep', pig: 'pig',
    horse: 'horse', poultry: 'poultry', bees: 'bee', fur_animals: 'fur', rabbit: 'rabbit',
  };
  function renderAnimalChips() {
    const box = $('#animal-chips');
    box.innerHTML = '';
    for (const a of VV.S.animals) {
      const b = document.createElement('button');
      b.className = 'chip'; b.dataset.animal = a.name;
      const ico = document.createElement('span');
      ico.className = 'ico-animal';
      ico.style.setProperty('--ico', `url("${new URL(`assets/icons/animals/animal_${ANIMAL_ICON[a.id] || 'paw'}.svg`, document.baseURI)}")`);
      b.append(ico, a.name);
      b.onclick = () => { haptic(); selectAnimal(a.name); };
      box.appendChild(b);
    }
  }
  function selectAnimal(name) {
    state.animal = name;
    store.set('animal', name);
    syncAnimalChips();
    const a = VV.S.animals.find((x) => x.name === name);
    $('#weight-hint').textContent = a?.weight_hint || '';
    recalc();
  }
  function syncAnimalChips() {
    for (const b of $('#animal-chips').children) b.classList.toggle('on', b.dataset.animal === state.animal);
    const a = VV.S.animals.find((x) => x.name === state.animal);
    $('#weight-hint').textContent = a?.weight_hint || '';
    $('#params-extra').classList.toggle('hidden', !state.animal);
    syncGenderPregnancy();
  }

  /* ---------- вес/стадо ---------- */
  const parseDec = (s) => { const v = String(s).trim().replace(',', '.'); return v && isFinite(+v) ? +v : 0; };
  function onWeight() {
    state.weight = parseDec($('#inp-weight').value);
    store.set('weight', $('#inp-weight').value);
    recalc();
  }
  function onHerd() {
    state.herd = Math.max(1, Math.min(1e6, Math.round(+$('#inp-herd').value || 1)));
    store.set('herd', state.herd);
    recalc();
  }

  /* ---------- пол/беременность/возраст ---------- */
  function syncGenderPregnancy() {
    for (const b of document.querySelectorAll('[data-gender]')) b.classList.toggle('on', b.dataset.gender === state.gender);
    for (const b of document.querySelectorAll('[data-preg]')) b.classList.toggle('on', b.dataset.preg === state.pregnancy);
    $('#age-out').textContent = `${state.ageMonths} мес`;
  }
  function recalc() {
    if (!state.drug || !state.animal) { hideResult(); return; }
    const d = VV.S.byId.get(state.drug.id);
    if (!d) { hideResult(); return; }
    const st = {
      animal: state.animal, weight: state.weight, gender: state.gender,
      pregnant: state.gender === 'female' && ['early', 'mid', 'late'].includes(state.pregnancy),
      lactating: state.gender === 'female' && state.pregnancy === 'lactating',
      young: VV.ageCategory(state.animal, state.ageMonths) === 'young',
      old: VV.ageCategory(state.animal, state.ageMonths) === 'old',
      herdMode: state.herd > 1, herdCount: state.herd,
      dosePick: state.dosePick,
    };
    state.result = VV.calculate(d, st);
    renderResult();
    if (state.result && !state.result.error) saveHistory(state.result);
  }

  /* ---------- поиск препарата ---------- */
  let searchTimer;
  function onDrugInput() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const q = $('#inp-drug').value.trim();
      const box = $('#drug-results');
      if (!q) { box.classList.add('hidden'); return; }
      const hits = VV.search(q, state.animal, 30);
      // VV.search отдаёт [score, id, name, inn] — раньше распаковывалось как
      // [id, name, inn]: в списке показывался один препарат, выбирался другой.
      box.innerHTML = hits.map(([_score, id, name, inn]) => {
        const d = VV.S.byId.get(id);
        const calcOk = !d || d.calculator_applicable !== false || d.fixed_dose;
        const fav = state.favorites.has(id) ? '<span class="badge badge-fav">★</span>' : '';
        const badge = calcOk ? '<span class="badge badge-calc">расчёт</span>' : '';
        return `<button class="drug-item" data-id="${id}"><b>${esc(name)}</b>${badge}${fav}
          <span class="sub">${esc(inn || '')}${d?.concentration ? ' · ' + d.concentration + ' ' + esc(d.concentration_unit || '') : ''}${d?.form ? ' · ' + esc(d.form) : ''}</span></button>`;
      }).join('') || '<div class="empty">Ничего не найдено</div>';
      box.classList.toggle('hidden', !hits.length);
      for (const b of box.querySelectorAll('[data-id]'))
        b.onclick = () => { haptic(); selectDrug(+b.dataset.id); };
    }, 120);
  }
  function selectDrug(id) {
    const d = VV.S.byId.get(id);
    if (!d) return;
    state.drug = d;
    state.dosePick = 'mid';
    $('#inp-drug').value = d.name;
    $('#drug-results').classList.add('hidden');
    recalc();
  }

  /* ---------- карточка результата ---------- */
  function hideResult() { $('#result-card').classList.add('hidden'); $('#btn-speak-result').classList.add('hidden'); }
  function renderResult() {
    const r = state.result;
    if (!r) { hideResult(); return; }
    const c = $('#result-card');
    c.classList.toggle('risky', !!r.risk.length);
    if (r.error) {
      c.innerHTML = `<div class="rc-error">${esc(r.error)}</div>`;
      c.classList.remove('hidden'); $('#btn-speak-result').classList.add('hidden');
      return;
    }
    const d = r.drug;
    const fav = state.favorites.has(d.id);
    const doseBig = r.calc?.type === 'fixed' ? esc(r.calc.fixedText)
      : r.calc?.type === 'calc' ? VV.fmtVolume(r.calc.volume, r.calc.unit)
      : '';
    const pick = r.canPick ? `
      <div class="rc-pick"><span>доза</span>
        <input id="dose-range" type="range" min="0" max="2" step="1" value="${state.dosePick === 'min' ? 0 : state.dosePick === 'max' ? 2 : 1}">
        <span>${esc(r.calc.effUnit)}</span></div>` : '';
    const herdLine = r.herd > 1 && r.calc?.type === 'calc'
      ? `<div class="herd">На стадо (${r.herd} гол.): ${VV.fmtVolume(r.calc.volume * r.herd, r.calc.unit)}</div>`
      : r.herd > 1 && r.calc?.type !== 'calc' ? `<div class="herd">На стадо (${r.herd} гол.) — умножьте на поголовье</div>` : '';
    const block = (cls, title, items) => items.length
      ? `<div class="rc-block ${cls}"><div class="rc-block-title">${title}</div><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '';
    const miaCats = r.mia ? [...new Set([...r.mia.rows.map((m) => m.cat), ...(r.mia.out ? ['вне мед. применения'] : [])])].join(', ') : '';
    const mia = r.mia ? `<details class="rc-mia">
        <summary>ВОЗ MIA: ${esc(miaCats)}</summary>
        ${r.mia.rows.map((m) => `<div><span class="mia-cat">${esc(m.cat)}</span> — ${esc(m.name)}</div>`).join('')}
        ${r.mia.out ? `<div><span class="mia-cat">ВОЗ: вне медицинского применения</span> — ${esc(r.mia.out)}</div>` : ''}
        ${r.mia.rows.length ? `<div class="mia-hint">Класс важности антимикробного для медицины человека (ВОЗ MIA 2024). Машина напоминает, человек решает.</div>` : ''}
      </details>` : '';
    c.innerHTML = `
      <div class="rc-head">
        <div style="flex:1"><h3>${esc(d.name)}</h3><div class="rc-form">${esc(d.form || '')}${r.weightWarning ? ' · ' + esc(r.weightWarning) : ''}</div></div>
        <button class="rc-fav ${fav ? 'on' : ''}" id="btn-fav" aria-label="Избранное">${fav ? '★' : '☆'}</button>
      </div>
      ${doseBig ? `<div class="rc-dose"><div class="big">${doseBig}</div>${r.calc?.type === 'calc' && VV.practicalHint(r.calc.volume, r.calc.unit) ? `<div class="dose-note">${esc(VV.practicalHint(r.calc.volume, r.calc.unit))}</div>` : ''}${r.note ? `<div class="dose-note">${esc(r.note)}</div>` : ''}${herdLine}</div>` : ''}
      ${pick}
      <div class="rc-meta">
        ${r.method ? `<div class="m"><span>Способ</span><span>${esc(r.method)}</span></div>` : ''}
        ${r.frequency ? `<div class="m"><span>Кратность</span><span>${esc(r.frequency)}</span></div>` : ''}
        ${r.course ? `<div class="m"><span>Курс</span><span>${esc(r.course)}</span></div>` : ''}
      </div>
      ${r.withdrawalText || r.withdrawalDays > 0 ? `<div class="rc-block rc-withdrawal"><div class="rc-block-title">⏱ Каренция${r.withdrawalDays > 0 ? ` · до ${wdDate(r.withdrawalDays)}` : ''}</div><div style="font-size:.85rem;margin-top:4px">${r.withdrawalText ? esc(r.withdrawalText).split(' | ').map(esc).join('<br>') : `${r.withdrawalDays} дней`}</div>${r.withdrawalDays > 0 ? '<button class="chip" id="btn-cal" style="margin-top:6px">В календарь</button>' : ''}</div>` : ''}
      <div class="rc-actions" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
        <button class="chip" id="btn-memo">Памятка владельцу</button>
        <button class="chip" id="btn-card">Для карты</button>
      </div>
      ${block('rc-risk', 'ЗАПРЕЩЕНО!', r.risk)}
      ${block('rc-warn', 'Меры предосторожности', r.warnings)}
      ${block('rc-se', `Побочные эффекты (${r.sideEffects.length})`, r.sideEffects)}
      ${r.interactions.length ? block('rc-risk', 'Взаимодействия с другими препаратами', r.interactions.map((p) => `${p.drug1} + ${p.drug2}: ${p.effect}. ${p.consequence} — ${p.recommendation}`)) : ''}
      ${mia}`;
    c.classList.remove('hidden');
    $('#btn-fav').onclick = () => { toggleFavorite(d.id); renderResult(); };
    // Task 285: памятка, строка для медкарты, напоминание в календарь.
    $('#btn-memo').onclick = async () => {
      const text = memoText(r);
      if (navigator.share) {
        try { await navigator.share({ title: 'Памятка владельцу', text }); return; } catch {}
      }
      await copyText(text, 'Памятка скопирована');
    };
    $('#btn-card').onclick = () => copyText(cardText(r), 'Скопировано для медкарты');
    if ($('#btn-cal')) {
      $('#btn-cal').onclick = () => {
        const date = new Date(Date.now() + r.withdrawalDays * 864e5);
        downloadIcs(date, 'ВетВойс: окончание каренции', memoText(r));
      };
    }
    const range = $('#dose-range');
    if (range) range.oninput = () => { state.dosePick = ['min', 'mid', 'max'][+range.value]; recalc(); };
    const speakable = speechText(r);
    $('#btn-speak-result').classList.toggle('hidden', !speakable);
  }
  /* ---------- памятка / медкарта / календарь (Task 285) ---------- */
  const pad2 = (n) => String(n).padStart(2, '0');
  const wdDate = (days) => {
    const d = new Date(Date.now() + days * 864e5);
    return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
  };
  function memoText(r) {
    const lines = ['Памятка владельцу', `Препарат: ${r.drug.name}`];
    if (r.calc?.type === 'fixed') lines.push(`Доза: ${r.calc.fixedText}`);
    else if (r.calc?.type === 'calc') lines.push(`Доза: ${VV.fmtVolume(r.calc.volume, r.calc.unit)}`);
    if (r.method) lines.push(`Способ: ${r.method}`);
    if (r.frequency) lines.push(`Кратность: ${r.frequency}`);
    if (r.course) lines.push(`Курс: ${r.course}`);
    if (r.withdrawalDays > 0) lines.push(`Не использовать мясо/молоко до ${wdDate(r.withdrawalDays)}`);
    if (r.withdrawalText) lines.push(`Ограничения: ${r.withdrawalText}`);
    return lines.join('\n');
  }
  function cardText(r) {
    const now = new Date();
    const date = `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()}`;
    const dose = r.calc?.type === 'fixed' ? r.calc.fixedText
      : r.calc?.type === 'calc' ? VV.fmtVolume(r.calc.volume, r.calc.unit) : '';
    return [
      date,
      state.animal,
      state.weight ? `${String(state.weight).replace('.', ',')} кг` : null,
      r.drug.name,
      r.drug.inn ? `ДВ: ${r.drug.inn}` : null,
      dose || null,
      r.method,
      r.frequency,
      r.withdrawalDays > 0 ? `Каренция ${r.withdrawalDays} дн` : null,
    ].filter(Boolean).join(' | ');
  }
  async function copyText(text, toastMessage) {
    try {
      await navigator.clipboard.writeText(text);
      toast(toastMessage);
    } catch {
      toast('Не удалось скопировать');
    }
  }
  function downloadIcs(date, title, description) {
    const stamp = (d) => `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}00Z`;
    const end = new Date(date.getTime() + 3600e3);
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//VetVoice//RU', 'BEGIN:VEVENT',
      `UID:vv-${date.getTime()}@vetvoice`, `DTSTAMP:${stamp(new Date())}`,
      `DTSTART:${stamp(date)}`, `DTEND:${stamp(end)}`,
      `SUMMARY:${title}`, `DESCRIPTION:${description.replace(/\n/g, '\\n')}`,
      'END:VEVENT', 'END:VCALENDAR',
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'vetvoice-reminder.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Файл напоминания сохранён');
  }

  function speechText(r) {
    if (!r?.calc) return '';
    const d = r.drug;
    const parts = [`${d.name}.`];
    if (r.calc.type === 'fixed') parts.push(`Доза: ${r.calc.fixedText}.`);
    else if (r.calc.type === 'calc') {
      parts.push(`${VV.fmtVolume(r.calc.volume, r.calc.unit).replace(/(\d),(\d)/g, '$1 запятая $2')}.`);
      if (r.method) parts.push(r.method + '.');
      if (r.frequency) parts.push(r.frequency + '.');
      if (r.herd > 1) parts.push(`На стадо ${r.herd} голов: ${VV.fmtVolume(r.calc.volume * r.herd, r.calc.unit).replace(/(\d),(\d)/g, '$1 запятая $2')}.`);
    } else parts.push('Расчёт по инструкции.');
    // PWA-фикс: озвучка читает и КРИТИЧЕСКИЕ запреты, не только обычные предупреждения.
    if (r.risk.length) parts.push(`Внимание! Запрещено: ${r.risk[0].replace('✗ ', '')}`);
    else if (r.warnings.length) parts.push(`Внимание! ${r.warnings[0]}`);
    if (r.withdrawalDays > 0) parts.push(`Срок ожидания ${r.withdrawalDays} дней.`);
    return parts.join(' ');
  }

  /* ---------- избранное / история ---------- */
  function toggleFavorite(id) {
    if (state.favorites.has(id)) state.favorites.delete(id); else state.favorites.add(id);
    store.set('favorites', [...state.favorites]);
    updateCounts();
  }
  function saveHistory(r) {
    const e = { t: Date.now(), drug: r.drug.name, drugId: r.drug.id, animal: r.animal, weight: state.weight,
      volume: r.calc?.type === 'calc' ? VV.fmtVolume(r.calc.volume, r.calc.unit) : r.calc?.fixedText || '', unit: r.calc?.unit || '', herd: r.herd };
    if (state.history[0]?.drugId === e.drugId && state.history[0]?.animal === e.animal && state.history[0]?.weight === e.weight) return;
    state.history.unshift(e);
    if (state.history.length > 50) state.history.length = 50;
    store.set('history', state.history);
    updateCounts();
  }
  function updateCounts() {
    $('#history-count').textContent = `${state.history.length} записей`;
    $('#favorites-count').textContent = `${state.favorites.size} препаратов`;
  }

  /* ---------- экраны ---------- */
  // Было `history, favorites` — таких функций нет (historyPage/favoritesPage),
  // ReferenceError убивал весь скрипт ниже: навигация и обработчики не вставали.
  const PAGES = { interactions, withdrawal, emergency, antidotes, diseases, fluid, symptoms: symptomsPage, protocols: protocolsPage, adjustments: adjustmentsPage, history: historyPage, favorites: favoritesPage, about };
  let currentPage = null;
  const backStack = [];
  function nav(name) {
    haptic();
    if (PAGES[name]) {
      backStack.push(['home']);
      showPage(PAGES[name](), name);
    } else showView(name);
  }
  function showPage(html, title) {
    currentPage = title;
    $('#page-body').innerHTML = html;
    $('#view-home').classList.add('hidden');
    $('#view-more').classList.add('hidden');
    $('#view-page').classList.remove('hidden');
    $('#btn-back').classList.remove('hidden');
    $('#app-title').textContent = ({ interactions: 'Взаимодействия', withdrawal: 'Каренция', emergency: 'Неотложные состояния', antidotes: 'Антидоты', diseases: 'Болезни', fluid: 'Инфузионная терапия', symptoms: 'Поиск по симптому', protocols: 'Протоколы лечения', adjustments: 'Корректировки доз', history: 'История', favorites: 'Избранное', about: 'О приложении' })[title] || 'VetVoice';
  }
  function goHome() {
    backStack.length = 0; currentPage = null;
    $('#view-page').classList.add('hidden');
    $('#view-more').classList.add('hidden');
    $('#view-home').classList.remove('hidden');
    $('#btn-back').classList.add('hidden');
    $('#app-title').textContent = 'VetVoice';
  }
  function showView(name) {
    backStack.length = 0;
    $('#view-page').classList.add('hidden');
    $('#view-home').classList.toggle('hidden', name !== 'home');
    $('#view-more').classList.toggle('hidden', name !== 'more');
    $('#btn-back').classList.toggle('hidden', name === 'home');
    $('#app-title').textContent = name === 'more' ? 'Справочники' : 'VetVoice';
    if (name === 'more') updateCounts();
  }

  /* ---------- справочники ---------- */
  const searchBox = (ph, id) => `<div class="search-row"><input id="${id}" type="search" placeholder="${ph}"></div>`;
  function bindPageSearch(id, render) {
    const inp = document.getElementById(id);
    if (!inp) return;
    const rerun = () => render(inp.value.trim().toLowerCase());
    inp.oninput = () => setTimeout(rerun, 120);
    rerun();
  }
  function interactions() {
    const list = VV.S.db.interactions?.interactions || [];
    const html = searchBox('препарат…', 'q-inter') + '<div id="out"></div>';
    function render(q) {
      const rows = q ? list.filter((p) => p.drug1.includes(q) || p.drug2.includes(q)) : list;
      document.getElementById('out').innerHTML = rows.map((p) => `
        <div class="page-block"><h3>${esc(p.drug1)} + ${esc(p.drug2)}
          <span class="sev sev-${p.severity}">${{ critical: 'критично', major: 'значимо', minor: 'умеренно' }[p.severity] || p.severity}</span></h3>
          <div>${esc(p.effect)}</div><div class="sub">${esc(p.consequence)}</div>
          ${p.recommendation ? `<div class="sub">→ ${esc(p.recommendation)}</div>` : ''}</div>`).join('') || '<div class="empty">Ничего не найдено</div>';
    }
    setTimeout(() => bindPageSearch('q-inter', render), 0);
    return html;
  }
  function withdrawal() {
    const db = VV.S.db.withdrawal;
    const list = db?.drugs || [];
    const animals = ['КРС', 'МРС', 'Свиньи', 'Птица', 'Кролики', 'Собаки', 'Кошки', 'Лошади', 'Пушные звери'];
    let sel = state.animal || 'КРС';
    const html = `${searchBox('МНН препарата…', 'q-wd')}
      <div class="chips" id="wd-animal">${animals.map((a) => `<button class="chip ${a === state.animal ? 'on' : ''}" data-wd="${a}">${a}</button>`).join('')}</div>
      <div id="out"></div>`;
    function render(q) {
      const rows = q ? list.filter((x) => x.inn.includes(q)) : list;
      const PROD = { 'КРС': ['meat', 'milk'], 'МРС': ['meat', 'milk'], 'Свиньи': ['meat'], 'Птица': ['meat', 'eggs'] };
      const prods = PROD[sel] || ['meat'];
      const L = { meat: 'Мясо', milk: 'Молоко', eggs: 'Яйца' };
      document.getElementById('out').innerHTML = rows.map((x) => {
        const block = x.products[sel] || x.products['all'];
        if (!block) return '';
        return `<div class="page-block"><h3>${esc(x.inn)}</h3>${prods.map((p) => {
          const v = block[p];
          const txt = v == null ? 'не указан' : typeof v === 'number' ? `${v} сут` : esc(v);
          return `<div class="m"><span style="color:var(--muted);font-size:.8rem">${L[p]}</span> — <b>${txt}</b></div>`;
        }).join('')}${x.notes ? `<div class="sub">${esc(x.notes)}</div>` : ''}</div>`;
      }).join('') || '<div class="empty">Нет данных по этому виду</div>';
    }
    setTimeout(() => {
      bindPageSearch('q-wd', render);
      for (const b of document.querySelectorAll('[data-wd]'))
        b.onclick = () => { sel = b.dataset.wd; for (const x of document.querySelectorAll('[data-wd]')) x.classList.toggle('on', x === b); const q = document.getElementById('q-wd').value.trim().toLowerCase(); render(q); };
    }, 0);
    return html;
  }
  function emergency() {
    const list = VV.S.db.emergency?.protocols || [];
    const html = searchBox('состояние…', 'q-em') + '<div id="out"></div>';
    function render(q) {
      const rows = q ? list.filter((p) => (p.name + p.code + p.indication).toLowerCase().includes(q)) : list;
      document.getElementById('out').innerHTML = rows.map((p) => `
        <div class="page-block"><h3>${esc(p.name)} ${p.code ? `<span class="sub">${esc(p.code)}</span>` : ''}</h3>
          <div class="sub">${esc(p.indication || '')}</div>
          <ol>${(p.algorithm || []).map((s) => `<li><b>${esc(s.action)}</b>${s.detail ? ' — ' + esc(s.detail) : ''}</li>`).join('')}</ol>
          ${(p.drugs || []).length ? `<div class="sub" style="margin-top:8px">Препараты:</div><ul>${p.drugs.map((x) => `<li>${esc(x.drug)} — ${esc(x.dose)} ${esc(x.route || '')} ${esc(x.frequency || '')}</li>`).join('')}</ul>` : ''}</div>`).join('');
    }
    setTimeout(() => bindPageSearch('q-em', render), 0);
    return html;
  }
  function antidotes() {
    const list = VV.S.db.antidotes?.poisonings || [];
    const html = searchBox('токсин или симптом…', 'q-an') + '<div id="out"></div>';
    function render(q) {
      const rows = q ? list.filter((x) => (x.toxin + (x.common_names || []).join(' ') + x.symptoms.join(' ')).toLowerCase().includes(q)) : list;
      document.getElementById('out').innerHTML = rows.map((x) => `
        <div class="page-block"><h3>${esc(x.toxin)}</h3>
          <div class="sub">Синонимы: ${esc((x.common_names || []).join(', ') || '—')}</div>
          <div style="margin-top:6px"><b>Симптомы:</b> ${esc(x.symptoms.join(', '))}</div>
          <div><b>Антидот:</b> ${esc(x.antidote || '—')}${x.antidote_dose ? ` — ${esc(x.antidote_dose)}` : ''}</div>
          ${x.alternative ? `<div class="sub">Альтернатива: ${esc(x.alternative)}</div>` : ''}
          ${x.notes ? `<div class="sub" style="color:var(--red)">${esc(x.notes)}</div>` : ''}
          ${x.prognosis ? `<div class="sub">Прогноз: ${esc(x.prognosis)}</div>` : ''}</div>`).join('');
    }
    setTimeout(() => bindPageSearch('q-an', render), 0);
    return html;
  }
  function diseases() {
    const list = VV.S.db.diseases?.diseases || [];
    const cats = VV.S.db.diseases?.categories || {};
    const html = searchBox('болезнь…', 'q-di') + '<div id="out"></div>';
    function render(q) {
      const rows = q ? list.filter((d) => d.name.toLowerCase().includes(q) || (d.code || '').toLowerCase().includes(q)) : list;
      document.getElementById('out').innerHTML = rows.map((d) => `
        <div class="page-block"><h3>${esc(d.name)} ${d.code ? `<span class="sub">${esc(d.code)}</span>` : ''}</h3>
          <div class="sub">${esc(cats[d.category] || d.category)} · ${esc((d.animals || []).join(', '))}</div></div>`).join('');
    }
    setTimeout(() => bindPageSearch('q-di', render), 0);
    return html;
  }
  function fluid() {
    const db = VV.S.db.fluid;
    if (!db) return '<div class="empty">Справочник загружается…</div>';
    // Калькулятор: поддерживающая доза 50 мл/кг/сут + дефицит вес×%×10
    // (значения из formulas в fluid.json), плюс скорость и капли.
    const calc = `<div class="page-block"><h3>Калькулятор инфузии</h3>
      <div class="grid2">
        <label class="field"><span>Вес, кг</span><input id="if-weight" type="text" inputmode="decimal" placeholder="например 12,5"></label>
        <label class="field"><span>Дегидратация</span><select id="if-dehyd">
          <option value="0">нет</option><option value="5">5% лёгкая</option>
          <option value="8">8% средняя</option><option value="10">10% тяжёлая</option>
        </select></label>
      </div>
      <div id="if-out" class="sub" style="margin-top:8px"></div></div>`;
    setTimeout(() => {
      const w = document.querySelector('#if-weight');
      const dh = document.querySelector('#if-dehyd');
      const out = document.querySelector('#if-out');
      if (!w || !dh || !out) return;
      const render = () => {
        const kg = Math.max(0, (String(w.value).replace(',', '.').match(/[0-9.]+/) || ['0'])[0] * 1);
        const pct = +dh.value;
        if (!kg) { out.innerHTML = 'Введите вес'; return; }
        const maint = kg * 50;
        const deficit = kg * pct * 10;
        const total = maint + deficit;
        const perHour = total / 24;
        const drops = (perHour * 20) / 60;
        out.innerHTML = `Поддержка: <b>${maint.toFixed(0)} мл/сут</b> · Дефицит: <b>${deficit.toFixed(0)} мл</b><br>
          Всего: <b>${total.toFixed(0)} мл/сут</b> = ${perHour.toFixed(0)} мл/ч ≈ ${drops.toFixed(0)} кап/мин (20 кап/мл)`;
      };
      w.oninput = render;
      dh.onchange = render;
      render();
    }, 0);
    return `${calc}<div class="page-block"><h3>${esc(db.formulas?.maintenance?.name || '')}</h3><div>${esc(db.formulas?.maintenance?.formula || '')} — ${esc(db.formulas?.maintenance?.example || '')}</div>
      ${Object.entries(db.formulas || {}).filter(([k]) => k !== 'maintenance').map(([k, f]) => `<div style="margin-top:6px"><b>${esc(f.name)}</b> — ${esc(f.formula)}</div>`).join('')}</div>
      <h2>Растворы</h2>${(db.solutions || []).map((s) => `<div class="page-block"><h3>${esc(s.name)} <span class="sub">${esc(s.type)} · ${esc(s.tonicity || '')}</span></h3><div class="sub">${esc(s.composition || '')}</div><div style="margin-top:6px">${esc((s.indications || []).join(', '))}</div><div class="sub">Скорость: ${esc(s.rate || '')}</div></div>`).join('')}
      <h2>Добавки</h2>${(db.additives || []).map((s) => `<div class="page-block"><h3>${esc(s.name)}</h3><div class="sub">${esc(s.indication)} · ${esc(s.concentration)}</div><ul>${Object.entries(s.doses || {}).map(([k, v]) => `<li>${esc(k.replace(/_/g, ' '))}: ${esc(v)}</li>`).join('')}</ul>${s.notes ? `<div class="sub" style="color:var(--red)">${esc(s.notes)}</div>` : ''}</div>`).join('')}
      <h2>Протоколы</h2>${(db.special_protocols || []).map((p) => `<div class="page-block"><h3>${esc(p.name)} <span class="sub">${esc(p.species || '')}</span></h3>${(p.protocol || []).map((ph) => `<div style="margin-top:6px"><b>${esc(ph.phase)}</b> — ${esc(ph.fluid)}, ${esc(ph.rate)}, ${esc(ph.duration)}</div>`).join('')}${(p.monitoring || []).length ? `<div class="sub" style="margin-top:6px">Контроль: ${esc(p.monitoring.join(', '))}</div>` : ''}</div>`).join('')}`;
  }
  function historyPage() {
    const html = state.history.length
      ? state.history.map((e, i) => `<div class="page-block"><h3>${esc(e.drug)}</h3>
          <div class="sub">${new Date(e.t).toLocaleString('ru-RU')} · ${esc(e.animal)} · ${e.weight} кг${e.herd > 1 ? ` · стадо ${e.herd}` : ''}</div>
          <div style="margin-top:4px"><b>${esc(e.volume)}</b></div>
          <button class="chip" data-hist="${i}" style="margin-top:8px">Повторить расчёт</button></div>`).join('')
      : '<div class="empty">История пуста</div>';
    setTimeout(() => {
      for (const b of document.querySelectorAll('[data-hist]'))
        b.onclick = () => {
          const e = state.history[+b.dataset.hist];
          goHome();
          selectAnimal(e.animal);
          $('#inp-weight').value = String(e.weight); onWeight();
          if (e.herd > 1) { $('#inp-herd').value = String(e.herd); onHerd(); }
          selectDrug(e.drugId);
        };
    }, 0);
    return html;
  }
  function favoritesPage() {
    const ids = [...state.favorites];
    const html = ids.length
      ? ids.map((id) => {
        const d = VV.S.byId.get(id);
        if (!d) return '';
        return `<div class="page-block"><h3>${esc(d.name)}</h3><div class="sub">${esc(d.inn || '')}${d.concentration ? ' · ' + d.concentration + ' ' + esc(d.concentration_unit || '') : ''} · ${esc((d.animals || []).join(', '))}</div>
          <button class="chip" data-fav-open="${id}" style="margin-top:8px">Открыть</button> <button class="chip chip-danger" data-fav-del="${id}">Убрать</button></div>`;
      }).join('') || '<div class="empty">Избранное пусто</div>'
      : '<div class="empty">Избранное пусто — отмечайте препараты звёздочкой в карточке результата</div>';
    setTimeout(() => {
      for (const b of document.querySelectorAll('[data-fav-open]')) b.onclick = () => { goHome(); selectDrug(+b.dataset.favOpen); };
      for (const b of document.querySelectorAll('[data-fav-del]')) b.onclick = () => {
        toggleFavorite(+b.dataset.favDel);
        const h = favoritesPage();
        $('#page-body').innerHTML = h;
      };
    }, 0);
    return html;
  }
  function symptomsPage() {
    const html = `<div class="field"><span>Симптом или слово в показаниях</span>
      <input id="sym-q" type="search" placeholder="рвота, хромота, кашель…"></div>
      <div id="sym-results"></div>`;
    setTimeout(() => {
      const inp = document.querySelector('#sym-q');
      const box = document.querySelector('#sym-results');
      if (!inp || !box) return;
      const render = () => {
        const q = VV.searchNorm(inp.value.trim());
        if (q.length < 3) {
          box.innerHTML = '<div class="empty">Введите минимум 3 буквы</div>';
          return;
        }
        const hits = [];
        for (const d of VV.S.drugs || []) {
          const ind = String(d.indications || '');
          if (!ind) continue;
          const pos = VV.searchNorm(ind).indexOf(q);
          if (pos < 0) continue;
          hits.push({ d, snippet: ind.slice(Math.max(0, pos - 30), pos + 90) });
          if (hits.length >= 60) break;
        }
        box.innerHTML = hits.length
          ? hits.map(({ d, snippet }) => `<div class="page-block"><h3>${esc(d.name)}</h3><div class="sub">…${esc(snippet)}…</div><button class="chip" data-sym-id="${d.id}" style="margin-top:6px">Открыть в калькуляторе</button></div>`).join('')
          : '<div class="empty">Ничего не найдено</div>';
        for (const b of box.querySelectorAll('[data-sym-id]'))
          b.onclick = () => { goHome(); selectDrug(+b.dataset.symId); };
      };
      inp.oninput = render;
      render();
    }, 0);
    return html;
  }

  function protocolsPage() {
    const list = (VV.S.db.protocols || {}).protocols || [];
    if (!list.length) return '<div class="empty">Протоколы не загружены</div>';
    const block = (p) => {
      const drugs = (p.treatment && p.treatment.primary && p.treatment.primary.drugs) || [];
      const drugsHtml = drugs.map((d) => `<div style="margin-top:6px"><b>${esc(d.name || '')}</b> ${esc(d.inn || '')} — ${esc(d.dose || '')}, ${esc(d.route || '')}, ${esc(d.frequency || '')}${d.duration ? ', ' + esc(d.duration) : ''}${d.waiting_period ? `<div class="sub">Ожидание: ${esc(d.waiting_period)}</div>` : ''}</div>`).join('');
      return `<details class="page-block"><summary><b>${esc(p.diagnosis || '')}</b> <span class="sub">${esc(p.code || '')} · ${esc(p.category_name || '')} · ${esc((p.species || []).join(', '))}</span></summary>
        <div class="sub" style="margin-top:6px">${esc(p.pathogen_type || '')} ${esc(p.severity || '')}</div>${drugsHtml}</details>`;
    };
    const html = `<div class="field"><span>Поиск по диагнозу</span><input id="pr-q" type="search" placeholder="ящур, мастит…"></div>
      <div id="pr-list">${list.map(block).join('')}</div>`;
    setTimeout(() => {
      const inp = document.querySelector('#pr-q');
      const box = document.querySelector('#pr-list');
      if (!inp || !box) return;
      inp.oninput = () => {
        const q = VV.searchNorm(inp.value.trim());
        const filtered = list.filter((p) => !q || VV.searchNorm(`${p.diagnosis || ''} ${p.code || ''}`).includes(q));
        box.innerHTML = filtered.map(block).join('') || '<div class="empty">Ничего не найдено</div>';
      };
    }, 0);
    return html;
  }

  function adjustmentsPage() {
    const db = VV.S.db.dose_adjustments || {};
    const renderVal = (v, depth = 0) => {
      if (v == null || typeof v !== 'object') return esc(String(v));
      if (Array.isArray(v)) return v.map((x) => renderVal(x, depth + 1)).join('');
      return Object.entries(v)
        .map(([k, x]) => `<div style="margin-left:${depth * 10}px"><b>${esc(k.replace(/_/g, ' '))}</b>: ${renderVal(x, depth + 1)}</div>`)
        .join('');
    };
    const titles = {
      renal_adjustment: 'Почки', hepatic_adjustment: 'Печень',
      age_adjustments: 'Возраст', cardiac_adjustment: 'Сердце',
      pregnancy_lactation: 'Беременность и лактация',
    };
    const body = Object.entries(titles)
      .filter(([k]) => db[k])
      .map(([k, title]) => `<div class="page-block"><h3>${esc(title)}</h3>${renderVal(db[k])}</div>`)
      .join('');
    return body || '<div class="empty">Корректировки не загружены</div>';
  }

  function about() {
    const html = `<div class="page-block"><h3>VetVoice PWA</h3>
      <div class="sub">Веб-версия калькулятора дозировок VetVoice. Данные — из оффлайн-базы нативного приложения (${(VV.S.drugs || []).length} препаратов).</div>
      <div style="margin-top:8px">Голос: Web Speech API. Работает офлайн после первой загрузки (Service Worker).</div>
      <div class="sub" style="margin-top:8px">Установка на iPhone: Safari → «Поделиться» → «На экран “Домой”». В приложении доступен полноразмерный экран и голосовой ввод.</div></div>
      <div class="page-block"><h3>Дисклеймер</h3><div class="sub">Справочник «как есть», без гарантий. Дозы носят ознакомительный характер и не являются назначением: перепроверяйте по актуальной инструкции производителя. Решение принимает ветеринарный врач.</div>
      <button class="chip chip-danger" id="btn-reset-accept" style="margin-top:10px">Показывать дисклеймер при запуске</button></div>
      <div class="page-block"><h3>Голос</h3><div class="chips"><button class="chip ${state.autoSpeak ? 'on' : ''}" id="btn-autospeak">Автоозвучка результата</button></div>
      <div class="sub" style="margin-top:6px">Примеры: «собака 15 кг энрофлоксацин», «крс 400 кг окситоцин стадо 30 голов», «повтори», «стоп».</div></div>`;
    setTimeout(() => {
      document.getElementById('btn-reset-accept').onclick = () => { store.set('accepted', false); toast('Дисклеймер покажется при следующем запуске'); };
      document.getElementById('btn-autospeak').onclick = (e) => {
        state.autoSpeak = !state.autoSpeak; store.set('autoSpeak', state.autoSpeak);
        e.target.classList.toggle('on', state.autoSpeak);
        toast(state.autoSpeak ? 'Автоозвучка включена' : 'Автоозвучка выключена');
      };
    }, 0);
    return html;
  }
  /* ---------- голосовой цикл ---------- */
  let handsFree = false;
  function applyParsed(p) {
    let changed = false;
    if (p.animal && p.animal !== state.animal) { selectAnimal(p.animal); changed = true; }
    if (p.gender && p.gender !== state.gender) { state.gender = p.gender; store.set('gender', p.gender); changed = true; }
    if (p.age) { state.ageMonths = p.age.months; store.set('ageMonths', p.age.months); changed = true; }
    if (p.pregnancy) { state.pregnancy = p.pregnancy; store.set('pregnancy', p.pregnancy); changed = true; }
    if (p.herd) { $('#inp-herd').value = String(p.herd); onHerd(); changed = true; }
    if (p.weight) { $('#inp-weight').value = String(p.weight).replace('.', ','); onWeight(); changed = true; }
    if (p.drug?.matches?.length === 1 || p.drug?.drug) {
      const id = (p.drug.drug || p.drug.matches[0]).id;
      selectDrug(id); changed = true;
    } else if (p.drug?.matches?.length > 1) {
      toast(`Найдено ${p.drug.matches.length} препаратов — уточните в поиске`);
      $('#inp-drug').value = p.drug.matches[0].name; onDrugInput();
    } else if (p.drug?.viaAlias) {
      toast(`Препарат «${p.drug.viaAlias}» не найден`);
    }
    if (!changed && !p.drug && !p.weight) {
      $('#voice-status').textContent = 'Не распознано — скажите: «собака 15 кг энрофлоксацин»';
      return;
    }
    if (changed && state.result?.calc?.type === 'calc' && state.autoSpeak) {
      const t = speechText(state.result);
      setTimeout(() => { if (t && Voice.speakGuard.n === 0) Voice.speak(t); }, 350);
    }
  }
  function wireVoice() {
    if (!Voice.supported()) {
      $('#btn-mic').style.display = 'none';
      return;
    }
    Voice.onPartial((t) => { $('#voice-status').textContent = t; });
    Voice.onResult(({ text, command }) => {
      if (command === 'stop') { stopVoice(); Voice.stopSpeaking(); toast('Остановлено'); return; }
      if (command === 'repeat') { const t = state.result && speechText(state.result); if (t) Voice.speak(t); else toast('Пока нечего повторять'); return; }
      if (command === 'reset') { $('#inp-weight').value = ''; $('#inp-drug').value = ''; state.drug = null; onWeight(); hideResult(); Voice.speak('Сброс выполнен'); return; }
      if (command === 'help') { Voice.speak('Говорите: вид животного, вес, препарат. Например: собака 15 килограмм энрофлоксацин. Команды: повтори, сброс, стоп.'); return; }
      if (command === 'ear') { goHome(); return; }
      $('#voice-status').textContent = `"${text}"`;
      const sel = state.animal ? state.animal : null;
      const p = Voice.parse(text, sel);
      applyParsed(p);
    });
    Voice.onError((m) => { $('#voice-status').textContent = m; toast(m); });
    Voice.onState((on) => {
      $('#btn-mic').classList.toggle('active', on);
      $('#voice-banner').classList.toggle('hidden', !on);
      if (on) $('#voice-status').textContent = 'Слушаю…';
    });
  }
  function startVoice() {
    Voice.warmupSpeech();
    // iOS: recognition требует https и жеста пользователя — мы уже в обработчике тапа.
    goHome();
    handsFree = true;
    Voice.start();
  }
  function stopVoice() { handsFree = false; Voice.stop(); }

  /* ---------- экран/фокус ---------- */
  function keepAwake() {
    // iOS PWA: трюк с беззвучным looping-видео держит экран включённым.
    if (document.getElementById('awake-video')) return;
    const v = document.createElement('video');
    v.id = 'awake-video'; v.muted = true; v.playsInline = true; v.loop = true;
    v.setAttribute('playsinline', '');
    v.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0.01;pointer-events:none';
    try {
      const cnv = document.createElement('canvas');
      cnv.width = cnv.height = 2;
      const ctx = cnv.getContext('2d');
      setInterval(() => { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 2, 2); }, 1000);
      v.srcObject = cnv.captureStream(1);
      v.play().catch(() => {});
    } catch (_) {}
    document.body.appendChild(v);
  }

  /* ---------- биндинги ---------- */
  function wire() {
    $('#inp-weight').addEventListener('input', onWeight);
    $('#inp-herd').addEventListener('input', onHerd);
    $('#inp-drug').addEventListener('input', onDrugInput);
    $('#inp-drug').addEventListener('focus', () => $('#drug-results').classList.remove('hidden'));
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#inp-drug') && !e.target.closest('#drug-results')) $('#drug-results').classList.add('hidden');
    });
    for (const b of document.querySelectorAll('[data-gender]'))
      b.onclick = () => { haptic(); state.gender = b.dataset.gender; store.set('gender', state.gender); if (state.gender === 'male') { state.pregnancy = 'notPregnant'; store.set('pregnancy', state.pregnancy); } syncGenderPregnancy(); recalc(); };
    for (const b of document.querySelectorAll('[data-preg]'))
      b.onclick = () => { haptic(); state.pregnancy = b.dataset.preg; store.set('pregnancy', state.pregnancy); syncGenderPregnancy(); recalc(); };
    const setAge = (m) => { state.ageMonths = Math.max(1, Math.min(240, m)); store.set('ageMonths', state.ageMonths); syncGenderPregnancy(); recalc(); };
    $('#age-minus').onclick = () => setAge(state.ageMonths - 1);
    $('#age-plus').onclick = () => setAge(state.ageMonths + 1);
    // Task 283: тап по значению — точный ввод, а не сотня нажатий «+».
    $('#age-out').onclick = () => {
      const raw = prompt('Возраст в месяцах (1–240):', String(state.ageMonths));
      const m = parseInt(String(raw || '').replace(/[^0-9]/g, ''), 10);
      if (m) setAge(m);
    };
    $('#btn-params').onclick = () => {
      const hidden = $('#params-extra').classList.toggle('hidden');
      $('#btn-params').textContent = hidden ? 'Пол / беременность / возраст ▾' : 'Свернуть ▴';
    };
    $('#btn-speak-result').onclick = () => { const t = speechText(state.result); if (t) { Voice.warmupSpeech(); Voice.speak(t); } };
    $('#btn-voice-stop').onclick = () => stopVoice();
    $('#btn-mic').onclick = () => { $('#btn-mic').classList.contains('active') ? stopVoice() : startVoice(); };
    $('#btn-theme').onclick = () => {
      const dark = document.body.classList.toggle('dark');
      store.set('dark', dark);
      document.querySelector('meta[name="theme-color"]').content = dark ? '#211E19' : '#097A38';
    };
    $('#btn-back').onclick = () => { haptic(); goHome(); };
    for (const b of document.querySelectorAll('[data-nav]')) b.onclick = () => nav(b.dataset.nav);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && currentPage) goHome(); });
    if (store.get('dark', matchMedia('(prefers-color-scheme: dark)').matches)) document.body.classList.add('dark');
    document.addEventListener('gesturestart', (e) => e.preventDefault()); // iOS: без зума
    let lastTouch = 0;
    document.addEventListener('touchend', (e) => { // iOS: без двойного тапа-зума
      const now = Date.now();
      if (now - lastTouch <= 300) e.preventDefault();
      lastTouch = now;
    }, { passive: false });
    if (handsFree) keepAwake(); // экран не гаснет, пока идёт голосовой сеанс
  }

  /* ---------- запуск ---------- */
  function init() {
    wire();
    wireVoice();
    updateCounts();
    if (!store.get('accepted', false)) {
      $('#disclaimer-overlay').classList.remove('hidden');
      $('#btn-accept').onclick = () => { store.set('accepted', true); $('#disclaimer-overlay').classList.add('hidden'); haptic(20); };
    }
    boot();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  document.addEventListener('DOMContentLoaded', init);
})();
