/* VetVoice PWA — ядро расчёта доз.
 * Порт lib/models/calc_drug.dart (calculateDose, checkContraindications),
 * lib/utils/species_safety.dart и VetProvider._recalculate нативного приложения.
 * Расхождения с нативкой помечены «PWA:». */
'use strict';
const VV = (() => {
  const norm = (s) => (s || '').toLowerCase().replaceAll('ё', 'е');
  const searchNorm = (s) => norm(s).replace(/[®™©]/g, '').trim();
  const looseKey = (s) => searchNorm(s).replace(/[^a-zа-я0-9]/g, '');
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const S = { animals: [], drugs: null, byId: null, index: null, db: {} };

  /* ---------- видовой фильтр предупреждений (species_safety.dart) ---------- */
  const PREFIX = {
    'КРС': ['коров', 'телят', 'телок', 'телк', 'телоч', 'бык', 'стельн', 'жвачн', 'рубц'],
    'МРС': ['овец', 'овц', 'ягнят', 'жвачн', 'рубц'],
    'Свиньи': ['свин', 'порос', 'хряк'],
    'Собаки': ['собак', 'щенк', 'кобел', 'псов'],
    'Кошки': ['кошк', 'котят', 'котен', 'кошач'],
    'Лошади': ['лошад', 'жереб'],
    'Птица': ['птиц', 'птич', 'несушк', 'цыплят', 'бройлер', 'инде', 'гус', 'яйц'],
    'Пчёлы': ['пчел'],
    'Пушные звери': ['пушн', 'норк', 'собол', 'лисиц', 'шиншил'],
    'Кролики': ['кролик', 'крольч'],
  };
  const EXACT = {
    'КРС': ['крс'],
    'МРС': ['мрс', 'коз', 'козы', 'козам', 'козами', 'козах', 'козел', 'козла', 'козлов'],
    'Собаки': ['пес', 'пса', 'псу', 'псом', 'псы', 'псов', 'псами', 'сук', 'суки', 'сукам', 'суками'],
    'Кошки': ['кот', 'кота', 'коту', 'коты', 'котов', 'котам', 'котами', 'котах'],
    'Лошади': ['конь', 'коня', 'коню', 'коней', 'коням'],
    'Птица': ['кур', 'куры', 'куру', 'курам', 'курами', 'курах', 'куриц', 'курица'],
  };
  const UNSUPPORTED = ['морск', 'хомяк', 'олен', 'рептил', 'грызун', 'экзот', 'верблюд', 'буйвол'];

  const SPECIES = Object.keys(PREFIX).map(norm);
  const canonical = (a) => (SPECIES.includes(norm(a)) ? norm(a) : null);
  const mentioned = (text) => {
    const t = norm(text);
    const hasMorsk = t.includes('морск');
    const found = new Set();
    for (const w of t.match(/[а-я]+/g) || []) {
      for (const [sp, stems] of Object.entries(PREFIX)) {
        if (sp === 'Свиньи' && hasMorsk && w.startsWith('свин')) continue;
        if (sp === 'Свиньи' && w.startsWith('свинц')) continue;
        if (stems.some((s) => w.startsWith(s)) || (EXACT[sp] || []).includes(w)) found.add(norm(sp));
      }
    }
    return found;
  };
  const splitSentences = (text) => {
    const out = [];
    for (const para of text.replaceAll('\r', ' ').split('\n')) {
      let buf = '';
      for (let i = 0; i < para.length; i++) {
        buf += para[i];
        const end = '.!?;'.includes(para[i]) && (i + 1 >= para.length || ' \t\u00A0'.includes(para[i + 1]));
        if (end) { if (buf.trim()) out.push(buf.trim()); buf = ''; }
      }
      if (buf.trim()) out.push(buf.trim());
    }
    return out;
  };
  const relevant = (sent, sp) => {
    const m = mentioned(sent);
    if (m.size) return m.has(sp);
    return ![...sent.matchAll(/[а-я]+/g)].some((x) => UNSUPPORTED.some((p) => x[0].startsWith(p)));
  };
  const filterText = (text, animal) => {
    const sp = canonical(animal);
    if (!text || !sp) return text || '';
    return splitSentences(text).filter((s) => relevant(norm(s), sp)).join(' ');
  };
  const filterList = (list, animal) => (list || []).map((s) => filterText(s, animal)).filter(Boolean);

  /* ---------- расчёт дозы (calculateDose) ---------- */
  const ME_RE = /(?:^|[^а-яёa-z])(?:ме|me|iu|ед)(?=$|[^а-яёa-z])/i;
  const unitMe = (u) => ME_RE.test(u);
  const round = (v, d) => { const p = 10 ** d; return Math.round(v * p) / p; };
  const fmtMe = (m) => (m >= 1e6 ? round(m / 1e6, 1) + ' млн' : m >= 1e3 ? round(m / 1e3, 0) + ' тыс' : String(round(m, 2)));

  function fmtVolume(v, unit) {
    // PWA: доза < 0,0005 не печатается как «0.000 мл»
    if (v > 0 && v < 0.0005) return `< 0,001 ${unit}`;
    const s = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3);
    return `${s.replace('.', ',')} ${unit}`;
  }

  // Практичный инструмент: шприц/таблетки (порт DoseRounding из нативки).
  function practicalHint(value, unit) {
    if (!(value > 0) || !isFinite(value)) return '';
    const u = String(unit || '').toLowerCase();
    const shortNum = (v) => (v === Math.round(v) ? String(Math.round(v)) : String(Math.round(v * 100) / 100).replace('.', ','));
    if (u.includes('шт') || u.includes('таб')) {
      const q = Math.round(value * 4) / 4;
      if (q < 0.25) return 'меньше ¼ таблетки';
      const whole = Math.floor(q), frac = q - whole;
      const f = frac === 0.25 ? '¼' : frac === 0.5 ? '½' : frac === 0.75 ? '¾' : '';
      return q === 1 ? '1 таблетка' : `${whole === 0 ? '' : whole}${f} таблетки`;
    }
    if (u.includes('г') && !u.includes('мг')) return `≈ ${shortNum(Math.round(value * 100) / 100)} г`;
    if (value < 0.02) {
      // PWA: 0.004 мл = 0.4 ед. U-100 — «~0 ед.» вводит в заблуждение.
      const units = value * 100;
      if (units < 0.05) return 'микродоза: меньше 0,1 ед. инсулинового шприца — сверяйтесь с инструкцией';
      const shown = units >= 10 ? Math.round(units) : Math.round(units * 10) / 10;
      return `микродоза: ~${String(shown).replace('.', ',')} ед. инсулинового шприца`;
    }
    let step, syringe;
    if (value < 0.2) { step = 0.01; syringe = '0.3–0.5'; }
    else if (value < 1) { step = 0.05; syringe = '1'; }
    else if (value < 3) { step = 0.1; syringe = '3'; }
    else if (value < 5) { step = 0.2; syringe = '5'; }
    else if (value < 10) { step = 0.5; syringe = '10'; }
    else if (value < 20) { step = 1; syringe = '20'; }
    else { step = 2; syringe = '20–50'; }
    return `≈ ${shortNum(Math.round(value / step) * step)} мл (шприц ${syringe} мл)`;
  }

  function doseParts(d, animal) {
    const asp = d.animal_specific || {};
    let ad = asp[animal];
    if (!ad) ad = Object.entries(asp).find(([k]) => norm(k) === norm(animal))?.[1];
    const has = (a) => num(a.dose_per_kg) > 0 || num(a.dose_me_per_kg) > 0
      || (num(a.dose_min) > 0 && num(a.dose_max) >= num(a.dose_min))
      || (num(a.dose_me_min) > 0 && num(a.dose_me_max) >= num(a.dose_me_min));
    const hasMe = (a) => num(a.dose_me_per_kg) > 0 || (num(a.dose_me_min) > 0 && num(a.dose_me_max) >= num(a.dose_me_min));
    const used = ad && has(ad) ? ad : null;
    let per = num(d.dose_per_kg), min = num(d.dose_min) || num(d.dose_per_kg), max = num(d.dose_max) || num(d.dose_per_kg), note = '', freq = d.frequency || '';
    if (used) {
      per = num(used.dose_per_kg) > 0 ? num(used.dose_per_kg) : (num(used.dose_min) + num(used.dose_max)) / 2;
      min = num(used.dose_min) > 0 ? num(used.dose_min) : num(used.dose_per_kg);
      max = num(used.dose_max) > 0 ? num(used.dose_max) : num(used.dose_per_kg);
      note = used.notes || '';
      if (used.frequency) freq = used.frequency;
    }
    const effUnit = used && used.dose_unit ? used.dose_unit : (d.dose_unit || 'мг/кг');
    let mePer = per, meMin = min, meMax = max;
    if (used && hasMe(used)) {
      mePer = num(used.dose_me_per_kg) > 0 ? num(used.dose_me_per_kg) : (num(used.dose_me_min) + num(used.dose_me_max)) / 2;
      meMin = num(used.dose_me_min) > 0 ? num(used.dose_me_min) : num(used.dose_me_per_kg);
      meMax = num(used.dose_me_max) > 0 ? num(used.dose_me_max) : num(used.dose_me_per_kg);
    }
    return { used, per, min, max, note, freq, effUnit, mePer, meMin, meMax };
  }

  function calculateDose(d, w, animal, pick = 'mid') {
    if (!(w > 0) || !isFinite(w)) return { type: 'unknown', note: 'Укажите корректный вес (положительное число)' };
    const fixed = d.fixed_dose || {};
    const fixedText = fixed[animal] ?? fixed['все'];
    if (fixedText != null) return { type: 'fixed', fixedText, frequency: d.frequency || '' };
    const unit = d.unit ?? 'мл';
    const conc = num(d.concentration), concMe = num(d.concentration_me);
    const P = doseParts(d, animal);
    if (P.used && pick !== 'mid') P.per = pick === 'min' ? P.min : P.max; // PWA: доза по нижней/верхней границе
    const eu = P.effUnit, out = { frequency: P.freq, effUnit: eu };
    const finish = (volume, kind, per, min, max) => ({ ...out, type: 'calc', kind, volume, per, min, max,
      unit: unit === 'г' ? 'г' : unit === 'шт' ? 'шт' : 'мл',
      note: `${fmtDose(min, max, per, eu)}\n${P.note}`.trim() });
    if (eu.includes('корма')) return { ...out, type: 'unknown', note: 'Доза указана на кг корма — норму задают по потреблению корма' };
    if (eu.trim().toLowerCase() === 'fixed') return { ...out, type: 'unknown', note: 'Фиксированная доза — см. инструкцию' };
    if (unitMe(eu)) {
      if (P.mePer <= 0) return { ...out, type: 'unknown', note: 'Доза в МЕ не указана' };
      if (concMe <= 0) return { ...out, type: 'unknown', note: `Доза ${fmtMe(P.mePer)} МЕ/кг, но концентрация в МЕ не указана — объём по инструкции` };
      const per = pick === 'mid' ? P.mePer : pick === 'min' ? P.meMin : P.meMax;
      const vol = eu.includes('животное') ? per / concMe : (per * w) / concMe;
      if (vol > w * 100) return { ...out, type: 'unknown', note: `Расчётный объём ${fmtVolume(vol, unit)} нереален для ${fmtKg(w)} кг — вероятно, неверная МЕ-концентрация. Сверьтесь с инструкцией.` };
      return finish(vol, 'me', per, P.meMin, P.meMax);
    }
    if (eu.includes('мл/животное')) return finish(P.per, 'animal', P.per, P.min, P.max);
    if (eu.includes('мл/кг')) return finish(P.per * w, 'mlkg', P.per, P.min, P.max);
    if (conc > 0 && P.per > 0) {
      const mcg = eu.toUpperCase().includes('МКГ');
      const vol = ((mcg ? P.per / 1000 : P.per) * w) / conc;
      if (vol > w * 100) return { ...out, type: 'unknown', note: `Расчётный объём ${fmtVolume(vol, unit)} нереален для ${fmtKg(w)} кг — вероятно, неверная концентрация. Сверьтесь с инструкцией.` };
      return finish(vol, 'mass', P.per, P.min, P.max);
    }
    return { ...out, type: 'unknown', note: 'Требуется расчёт по инструкции' };
  }

  const fmtKg = (w) => (Number.isInteger(w) ? String(w) : String(round(w, 2)).replace('.', ','));
  const fmtDose = (min, max, per, u) => {
    const f = (x) => String(round(x, 4)).replace('.', ',');
    return min !== max && min > 0 ? `${f(min)}–${f(max)} ${u}` : `${f(per)} ${u}`;
  };
  /* ---------- противопоказания (checkContraindications) ---------- */
  function contraindications(d, animal, st) {
    const c = d.contraindications || {};
    const risk = [], warn = [];
    const inList = (list, a) => !!a && (list || []).some((x) => norm(x) === norm(a));
    if (st.pregnant && c.pregnancy) {
      if ((c.pregnancy_contraindicated_animals || []).length) {
        if (inList(c.pregnancy_contraindicated_animals, animal)) risk.push(`ЗАПРЕЩЕНО ПРИ БЕРЕМЕННОСТИ для ${animal}!`);
      } else risk.push('ЗАПРЕЩЕНО ПРИ БЕРЕМЕННОСТИ!');
    }
    if (st.lactating && c.lactation && (!(c.lactation_contraindicated_animals || []).length || inList(c.lactation_contraindicated_animals, animal)))
      risk.push(`ЗАПРЕЩЕНО ПРИ ЛАКТАЦИИ${animal ? ' для ' + animal : ''}!`);
    if (st.young && c.young && (!(c.young_contraindicated_animals || []).length || inList(c.young_contraindicated_animals, animal)))
      risk.push('ЗАПРЕЩЕНО МОЛОДНЯКУ!');
    if (st.old && c.old && (!(c.old_contraindicated_animals || []).length || inList(c.old_contraindicated_animals, animal)))
      warn.push('С осторожностью для пожилых животных');
    if (st.gender === 'male') warn.push(...(c.gender_warnings?.male || []));
    if (st.gender === 'female') warn.push(...(c.gender_warnings?.female || []));
    const gaw = (c.gender_animal_warnings || {})[animal];
    if (gaw && gaw[st.gender]) warn.push(...gaw[st.gender]);
    if (animal) {
      const ad = doseParts(d, animal).used;
      if (ad) warn.push(...(ad.warnings || []));
      const aw = (c.animal_warnings || {})[animal] || Object.entries(c.animal_warnings || {}).find(([k]) => norm(k) === norm(animal))?.[1] || [];
      warn.push(...aw);
      for (const w of filterList(c.warnings || [], animal)) {
        const lw = w.toLowerCase();
        if (/самц|кобел|производител/.test(lw) && st.gender !== 'male') continue;
        if (/самк|телк|сука/.test(lw) || (/кошка/.test(lw) && /беремен/.test(lw))) { if (st.gender !== 'female') continue; }
        warn.push(w);
      }
    } else warn.push(...(c.warnings || []));
    return { risk, warn: [...new Set(warn)] };
  }

  const sideEffectMatches = (se, animal) => {
    if (!se.species) return true;
    const sp = canonical(animal);
    return [...se.species].some((s) => canonical(s) === sp);
  };
  const findSideEffects = (d) => { // SideEffectsDatabase.findByDrug
    const key = searchNorm(d.inn || d.name);
    const rec = (S.db.side_effects?.drugs || []).find((x) => searchNorm(x.drug) === key)
      || (S.db.side_effects?.drugs || []).find((x) => { const k = searchNorm(x.drug); return k.length >= 5 && key.includes(k); });
    return rec || null;
  };

  function ageCategory(animal, months) {
    const a = S.animals.find((x) => x.name === animal);
    if (!a) return 'adult';
    for (const g of a.age_groups || []) if (months <= g.max_months) return g.category;
    return 'old';
  }
  function validateWeight(animal, w) {
    const a = S.animals.find((x) => x.name === animal);
    if (!a) return null;
    if (w <= 0) return { error: 'Укажите вес животного' };
    if (w < a.min_weight) return { error: `Слишком маленький вес для ${a.name}! Минимум: ${a.min_weight} кг` };
    if (w > a.max_weight) return { error: `Слишком большой вес для ${a.name}! Максимум: ${a.max_weight} кг` };
    if (a.min_weight > 1 && w < a.min_weight * 2) return { warning: `Вес на нижней границе нормы для ${a.name}` };
    if (w > a.max_weight * 0.8) return { warning: `Вес на верхней границе нормы для ${a.name}` };
    return null;
  }

  /* ---------- полный результат ---------- */
  function calculate(d, st) {
    const animal = st.animal;
    const r = { drug: d, animal, herd: st.herdMode ? st.herdCount : 1, risk: [], warnings: [], sideEffects: [] };
    if (!(st.weight > 0)) return { ...r, error: 'Укажите вес животного' };
    const v = validateWeight(animal, st.weight);
    if (v?.error) return { ...r, error: v.error };
    const c = calculateDose(d, st.weight, animal, st.dosePick);
    Object.assign(r, { calc: c, method: d.method || '', frequency: c.type === 'fixed' ? '' : (c.frequency ?? d.frequency ?? ''), course: d.course_days || '', withdrawalDays: num(d.withdrawal_days), withdrawalText: d.withdrawal_text || '' });
    if (v?.warning) r.weightWarning = v.warning;
    if (c.type === 'unknown') {
      const all = d.fixed_dose && Object.keys(d.fixed_dose).length ? 'Дозировка по инструкции:\n' + Object.entries(d.fixed_dose).map(([k, x]) => `${k}: ${x}`).join('\n') : '';
      r.note = [c.note, all].filter(Boolean).join('\n');
      r.method = d.method || '';
    } else if (c.type === 'calc') r.note = c.note;
    const contra = contraindications(d, animal, st);
    r.risk = contra.risk;
    const se = filterList(d.side_effects || [], animal);
    const ad = doseParts(d, animal).used;
    if (ad) se.push(...(ad.side_effects || []));
    se.push(...((d.contraindications || {}).animal_side_effects?.[animal] || []));
    const dbSe = findSideEffects(d);
    for (const e of dbSe?.side_effects || []) if (sideEffectMatches(e, animal)) se.push(e.effect + (e.action ? ` → ${e.action}` : ''));
    if (dbSe?.mdr1_test) se.unshift(`MDR1-тест (породы группы колли): ${dbSe.mdr1_test}`);
    r.sideEffects = [...new Set(se)];
    r.warnings = contra.warn;
    r.interactions = interactionsFor(d, st.others || []);
    r.mia = miaFor(d);
    r.canPick = c.type === 'calc' && c.min < c.max;
    r.isVaccine = d.form_type === 'vaccine' || !!d.vaccine_specific || d.category === 'Иммунобиологические';
    return r;
  }

  function miaFor(d) {
    const cls = S.db.mia_classes, map = S.db.mia_drugs;
    if (!cls || !map) return null;
    const e = map.drugs?.[String(d.id)];
    const ids = e?.c || [];
    const cats = cls.categories || {};
    const rows = ids.map((id) => cls.classes.find((x) => x.id === id)).filter(Boolean)
      .map((x) => ({ name: x.name, cat: cats[x.category]?.short || x.category, advice: x.stewardship }));
    const oos = e?.out || (d.inn ? cls.out_of_scope?.[searchNorm(d.inn)] : null);
    if (!rows.length && !oos) return null;
    return { rows, out: oos || null };
  }

  /* ---------- взаимодействия ---------- */
  const interKeys = (d) => [d.name, d.inn].flatMap((s) => (s || '').split(',')).map(searchNorm).filter((s) => s.length >= 4);
  const interHit = (d, key) => { const k = searchNorm(key); return interKeys(d).some((x) => x === k || x.includes(k) || k.includes(x)); };
  const pairMatches = (p, a, b) => (interHit(a, p.drug1) && interHit(b, p.drug2)) || (interHit(a, p.drug2) && interHit(b, p.drug1));
  const interactionsFor = (d, others) => (S.db.interactions?.interactions || []).filter((p) => others.some((o) => o !== d && pairMatches(p, d, o)));

  /* ---------- поиск ---------- */
  function search(q, animal, limit = 60) {
    const n = searchNorm(q), l = looseKey(q);
    if (!n) return animal ? S.index.filter((x) => x[4] && (x[3] & animalBit(animal))).slice(0, limit) : [];
    const mask = animal ? animalBit(animal) : 0;
    const hits = [];
    for (const [id, name, inn, m, sel] of S.index) {
      if (!sel || (animal && !(m & mask))) continue;
      const a = searchNorm(name), b = searchNorm(inn);
      let score = 0;
      if (a === n) score = 4; else if (a.startsWith(n)) score = 3;
      else if (a.includes(n) || b === n) score = 2;
      else if (b.includes(n)) score = 1.5;
      else if (l.length >= 3 && (looseKey(name).includes(l) || looseKey(inn).includes(l))) score = 1;
      if (score) hits.push([score, id, name, inn]);
    }
    return hits.sort((x, y) => y[0] - x[0] || x[2].localeCompare(y[2], 'ru')).slice(0, limit);
  }
  const animalBit = (name) => 1 << S.animals.findIndex((a) => a.name === name);

  const fmtVolumeTotal = (r) => fmtVolume(r.calc.volume * r.herd, r.calc.unit);

  return { S, norm, searchNorm, looseKey, esc, num, round, fmtKg, fmtVolume, fmtMe, practicalHint, calculateDose, calculate, filterText, filterList, ageCategory, validateWeight, search, interactionsFor, interHit, animalBit, canonical };
})();
window.VV = VV;
