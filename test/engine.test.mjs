/* Node-гейт ядра PWA на РЕАЛЬНОЙ базе — порт идей real_database_test.dart.
 * Запуск: node test/engine.test.mjs   (из корня vetvoice-pwa)
 * Проверяет: парсинг базы целиком, расчёты-канарейки, единицы, видовой фильтр,
 * голосовой парсер (фиксы багов аудита). */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// engine.js/voice.js — обычные скрипты, не ESM: заворачиваем в vm.
import vm from 'node:vm';

const engineSrc = readFileSync(new URL('../js/engine.js', import.meta.url), 'utf8');
const voiceSrc = readFileSync(new URL('../js/voice.js', import.meta.url), 'utf8');

const sandbox = { console, window: {}, navigator: {}, caches: null, document: null, setTimeout, Math, RegExp, JSON };
vm.createContext(sandbox);
vm.runInContext(engineSrc, sandbox);
vm.runInContext(voiceSrc, sandbox);
const { VV, Voice } = sandbox.window;

const drugs = JSON.parse(readFileSync(new URL('../data/drugs.json', import.meta.url), 'utf8'));
const animalsJson = JSON.parse(readFileSync(new URL('../data/animals.json', import.meta.url), 'utf8'));
const seDb = JSON.parse(readFileSync(new URL('../data/side_effects.json', import.meta.url), 'utf8'));
VV.S.drugs = drugs;
VV.S.byId = new Map(drugs.map((d) => [d.id, d]));
VV.S.index = drugs.map((d) => [d.id, d.name, d.inn || '', (d.animals || []).reduce((m, a) => m | VV.animalBit(a), 0), d.calculator_applicable !== false || d.fixed_dose ? 1 : 0]);
VV.S.animals = animalsJson.animals;
VV.S.db.side_effects = seDb;

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  ok  ${name}`);
  else { failures++; console.error(`FAIL  ${name} ${extra}`); }
}
const byName = (n) => drugs.find((d) => d.name === n);

// ---------- парсинг ----------
check('база загружена целиком: 4132', drugs.length === 4132, `=${drugs.length}`);

// ---------- расчёты-канарейки ----------
const st = (animal, weight, extra = {}) => ({ animal, weight, gender: 'male', pregnant: false, lactating: false, young: false, old: false, herdMode: false, herdCount: 1, dosePick: 'mid', ...extra });
{
  // Фикс S-2: мл/кг не делится на концентрацию (натрия хлорид 0.9%)
  const nacl = byName('Натрия хлорид 0.9%') || drugs.find((d) => d.name.includes('Натрия хлорид'));
  if (nacl) {
    const r = VV.calculateDose(nacl, 500, 'КРС');
    check('Натрия хлорид 500 кг = 50 мл (мл/кг не делится)', r.type === 'calc' && Math.abs(r.volume - 50) < 0.01, JSON.stringify(r.volume));
  }
}
{
  // Фикс VV-001: мкг/кг → мг до деления
  const reg = byName('Регостенол');
  if (reg) {
    const r = VV.calculateDose(reg, 500, 'КРС');
    // в базе у Регостенола есть fixed_dose на КРС — проверяем только отсутствие мусора
    check('Регостенол не выдаёт 1920 мл', !(r.type === 'calc' && r.volume > 100), JSON.stringify(r));
  }
}
{
  // Окситоцин: строковая концентрация не участвует в расчёте
  const ox = byName('Окситоцин');
  check('Окситоцин парсится', !!ox);
  check('Окситоцин: концентрация текстом', ox.concentration_text === '5 МЕ, 10 МЕ');
  check('Окситоцин: концентрация_me=10', VV.num(ox.concentration_me) === 10);
}
{
  // Фикс VV-064: fixed-единица не даёт объёма
  const chist = drugs.find((d) => d.dose_unit === 'fixed' && VV.num(d.concentration) > 0 && VV.num(d.dose_per_kg) > 0);
  if (chist) {
    const r = VV.calculateDose(chist, 10, (chist.animals || [])[0] || '');
    check('fixed-единица → unknown, не мусор', r.type === 'unknown', JSON.stringify(r.note || ''));
  }
}
{
  // Фунгин: видовая доза собак 5 мг/кг, не топовая 30
  const fungin = byName('Фунгин® таблетки');
  if (fungin) {
    const r = VV.calculateDose(fungin, 10, 'Собаки');
    check('Фунгин собаке 10 кг = 0.5 г... считаем по видовой 5 мг/кг', r.type === 'calc' && Math.abs(r.per - 5) < 1e-9, `per=${r.per}`);
  }
}
{
  // Стадо
  const mar = byName('Мариния®');
  const r = VV.calculate(mar, st('Собаки', 10, { herdMode: true, herdCount: 5 }));
  check('Мариния 10 кг × стадо 5 — расчёт есть', r.calc?.type === 'calc');
}

// ---------- видовой фильтр ----------
check('«ЛАМИНИТ у лошадей!» скрыт от КРС', !VV.filterText('Ламинит у лошадей!', 'КРС').includes('Ламинит'));
check('«Ламинит у лошадей!» виден лошади', VV.filterText('Ламинит у лошадей!', 'Лошади').includes('Ламинит'));
check('«Запрещено для кроликов» виден кролику', VV.filterText('Запрещено для кроликов', 'Кролики').includes('кроликов'));
check('«курс лечения» не Птица', VV.filterList(['Давать в течение курса лечения'], 'Птица').length === 1);
check('«аминогликозидам» не МРС', VV.filterList(['Чувствительность к аминогликозидам'], 'МРС').length === 1);
check('«свинцовый» не Свиньи', VV.filterList(['При свинцовых отравлениях'], 'Свиньи').length === 1);

// ---------- голосовой парсер ----------
const P = (s, sel) => Voice.parse(s, sel);
check('«корова 400 килограмм» → вес 400', P('корова 400 килограмм').weight === 400);
check('«четыреста кг» → 400', P('четыреста кг').weight === 400);
check('«собака 12,5 кг» → 12.5', P('собака 12,5 кг').weight === 12.5);
check('«котёнок 400 г» → 0.4 кг', P('котёнок 400 г').weight === 0.4);
check('PWA-фикс: «собака 3 года» — не вес', P('собака 3 года амоксициллин').weight == null, String(P('собака 3 года амоксициллин').weight));
check('PWA-фикс: «стадо 300 голов» — не вес', P('стадо 300 голов').weight == null);
check('«стадо 50 голов» → herd 50', P('стадо 50 голов').herd === 50);
check('«три тысячи голов» → 3000', P('крс триста килограмм на три тысячи голов').herd === 3000);
check('«триста килограмм» → 300', P('триста килограмм').weight === 300);
check('«пятнадцать точка 2» → 15.2', P('вес пятнадцать точка 2').weight === 15.2);
check('«два с половиной кг» → 2.5', P('два с половиной кг').weight === 2.5);
check('«полтора кг» → 1.5', P('полтора кг').weight === 1.5);
check('PWA-фикс: «толтразурил стоп кокцид» — не stop', Voice.parseCommand('толтразурил стоп кокцид') == null);
check('«стоп» — stop', Voice.parseCommand('стоп') === 'stop');
check('«повтори» — repeat', Voice.parseCommand('повтори') === 'repeat');
check('PWA-фикс: «который» — не Кошки', P('который препарат лучше').animal == null);
check('«кошка» → Кошки', P('кошка 4 кг').animal === 'Кошки');
check('«корове» → КРС', P('корове 500 кг').animal === 'КРС');
check('«беременная» → mid', P('корова беременная 400 кг').pregnancy === 'mid');
check('«не беременная» → notPregnant', P('корова не беременная').pregnancy === 'notPregnant');
check('«лактация» → lactating', P('корова лактация').pregnancy === 'lactating');
check('«5 лет» → 60 мес', P('собака 5 лет').age?.months === 60);
check('«10 и 5 голов» не склеивается в 10.5', P('триста килограмм на 10 и 5 голов').herd === 5);
check('«вес 2 и 5 десятых» → 2.5', P('вес 2 и 5 десятых').weight === 2.5);

// ---------- поиск ----------
check('поиск «асд 10» находит АСД®', VV.search('асд 10', null, 5).some((h) => h[2].includes('АСД')));
check('поиск «энрофлон» находит группу', VV.search('энрофлон', null, 10).length > 0);
check('поиск с видом не выдаёт чужие виды', VV.search('амоксициллин', 'Кошки', 30).every((h) => {
  const d = VV.S.byId.get(h[0]); return !d || (d.animals || []).some((a) => VV.norm(a) === VV.norm('Кошки'));
}));

// ---------- озвучка-текст ----------
{
  const r = VV.calculate(byName('Мариния®'), st('Собаки', 10));
  check('engine: Мариния 10 кг = 4 мл (2 мг/кг × 10 ÷ 5 мг/мл)', r.calc.type === 'calc' && Math.abs(r.calc.volume - 4) < 0.01, String(r.calc.volume));
}

// ---------- форма выдачи поиска ----------
{
  // VV.search отдаёт [score, id, name, inn]. Потребители (шторка поиска,
  // голос) распаковывали как [id, name, inn] — показывался один препарат,
  // выбирался другой. Гейт держит контракт.
  const hits = VV.search('энро', null, 10);
  check('search: [score, id, name, inn], id ведёт к тому же имени',
    hits.length > 0 && hits.every((h) => VV.S.byId.get(h[1])?.name === h[2]),
    JSON.stringify(hits[0] || null));
}

// ---------- практичный инструмент ----------
{
  check('practical: 2,4 мл → шприц 3 мл', /3 мл/.test(VV.practicalHint(2.4, 'мл')), VV.practicalHint(2.4, 'мл'));
  check('practical: 12 мл → шприц 20 мл', /20 мл/.test(VV.practicalHint(12, 'мл')), VV.practicalHint(12, 'мл'));
  check('practical: 0,5 шт → ½ таблетки', VV.practicalHint(0.5, 'шт').includes('½'), VV.practicalHint(0.5, 'шт'));
}

// ---------- TTS/STT: контракт голосового модуля ----------
{
  // STT-парсер: фраза → структурированные поля (то, что Web Speech API
  // отдаёт текстом и что ест applyParsed).
  const p1 = P('собака 15 килограмм энрофлоксацин');
  check('STT-парсер: вид+вес+препарат распознаются', p1.animal === 'Собаки' && p1.weight === 15 && p1.drug?.drug != null, JSON.stringify({ animal: p1.animal, weight: p1.weight }));
  // TTS-текст: озвучка строится из расчёта (speechText — порт в app.js,
  // здесь проверяем, что все поля для него на месте).
  const r = VV.calculate(byName('Мариния®'), st('Собаки', 10));
  check('TTS-поля: имя+объём+единицы для озвучки', !!r.drug.name && r.calc.type === 'calc' && r.calc.volume > 0 && !!r.calc.unit, JSON.stringify(r.calc?.unit));
  check('Voice.speak-guard API на месте', typeof sandbox.window.Voice.speak === 'function' && 'speakGuard' in sandbox.window.Voice, '');
}

console.log(failures ? `\n=== ПРОВАЛЕНО: ${failures} ===` : '\n=== ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ ===');
process.exit(failures ? 1 : 0);
