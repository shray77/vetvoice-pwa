/* VetVoice PWA — голос.
 * Распознавание: Web Speech API (webkitSpeechRecognition, ru-RU, on-device
 * там, где iOS 14.5+/Safari 14.5+ его даёт). Озвучка: speechSynthesis.
 * Wake word на iOS невозможен в фоне (Safari глушит микрофон при блокировке
 * экрана) — hands-free работает, пока экран включён; keep-awake держим
 * через NoSleep-трюк с беззвучным <video> (см. app.js).
 * Парсер фраз — порт VoiceInputParser с фиксами багов аудита нативки:
 *  - возраст и поголовье не превращаются в вес;
 *  - «стоп-кокцид» и прочие бренды с «стоп-» не гасят сессию;
 *  - «который» не выбирает Кошек (матч животного по границам слов). */
'use strict';
const Voice = (() => {
  const NORM = VV.norm;

  /* ---------- команды ---------- */
  const COMMANDS = new Map([
    ['stop', ['стоп', 'хватит', 'остановись', 'остановить', 'прекрати', 'стой', 'тормози', 'молчи']],
    ['repeat', ['повтори', 'повторить', 'ещё раз', 'еще раз', 'скажи ещё', 'скажи еще', 'дубль']],
    ['reset', ['сброс', 'новый расчёт', 'новый расчет', 'заново', 'очистить', 'сначала', 'с нуля', 'обнули', 'сбрось']],
    ['help', ['помощь', 'что умеешь', 'помоги', 'команды', 'инструкция', 'хелп', 'подсказка']],
    ['ear', ['ухо', 'слушай', 'включи ухо', 'слушать', 'начни слушать', 'голосовой режим', 'микрофон', 'включи слух']],
  ]);
  // «стоп» матчится только как целое слово; «стоп-кокцид» не команда.
  const wordRe = (w) => new RegExp('(?:^|[^а-яёa-z-])' + w + '(?=$|[^а-яёa-z-])');
  function parseCommand(text) {
    const lower = text.toLowerCase().trim();
    const words = lower.split(/\s+/).length;
    for (const [type, keys] of COMMANDS)
      for (const k of keys)
        if (k.includes(' ') ? lower.includes(k) : wordRe(k).test(lower)) {
          // PWA-фикс (родной баг «стоп-кокцид гасит сессию»): слово-команда
          // внутри названия препарата («стоп кокцид») командой не считается,
          // если фраза длинная и содержит препарат.
          if (words > 2 && phraseHasDrug(lower)) return null;
          return type;
        }
    return null;
  }

  /* ---------- числительные словами → цифры ---------- */
  const NUMWORDS = {
    'ноль': 0, 'нуль': 0, 'один': 1, 'одна': 1, 'одно': 1, 'два': 2, 'две': 2, 'три': 3,
    'четыре': 4, 'пять': 5, 'шесть': 6, 'семь': 7, 'восемь': 8, 'девять': 9, 'десять': 10,
    'одиннадцать': 11, 'двенадцать': 12, 'тринадцать': 13, 'четырнадцать': 14, 'пятнадцать': 15,
    'шестнадцать': 16, 'семнадцать': 17, 'восемнадцать': 18, 'девятнадцать': 19, 'двадцать': 20,
    'тридцать': 30, 'сорок': 40, 'пятьдесят': 50, 'шестьдесят': 60, 'семьдесят': 70,
    'восемьдесят': 80, 'девяносто': 90, 'сто': 100, 'двести': 200, 'триста': 300,
    'четыреста': 400, 'пятьсот': 500, 'шестьсот': 600, 'семьсот': 700, 'восемьсот': 800, 'девятьсот': 900,
  };
  const MULTIPLIERS = { 'тысяча': 1000, 'тысячи': 1000, 'тысяч': 1000, 'миллион': 1e6, 'миллиона': 1e6, 'миллионов': 1e6 };

  function normalizeNumbers(input) {
    const words = input.split(' ');
    const out = [];
    let i = 0;
    while (i < words.length) {
      const bare = (w) => w.toLowerCase().replace(/[^а-яё]/g, '');
      if (NUMWORDS[bare(words[i])] != null || MULTIPLIERS[bare(words[i])] != null) {
        let total = 0, cur = 0, j = i;
        while (j < words.length) {
          const w = bare(words[j]), n = NUMWORDS[w], m = MULTIPLIERS[w];
          if (n != null) { cur += n; j++; }
          else if (m != null) { total += (cur || 1) * m; cur = 0; j++; }
          else break;
        }
        if (j > i) { out.push(String(total + cur)); i = j; continue; }
      }
      out.push(words[i]); i++;
    }
    return normalizeDecimals(out.join(' '));
  }

  function normalizeDecimals(s) {
    const ru = (re, f) => (s = s.replace(re, f));
    ru(/(\d+)\s+и\s+(\d+)\s+десятых(?![а-яё])/g, '$1.$2');
    ru(/(\d+)\s+и\s+(\d+)\s+сотых(?![а-яё])/g, (m, a, b) => `${a}.${b.padStart(2, '0')}`);
    ru(/(\d+)\s+(?:точка|запятая|целых)\s+(\d+)/g, '$1.$2');
    ru(/(\d+)\s+с\s+половиной(?![а-яё])/g, '$1.5');
    ru(/(\d+)\s+(?:с|и)\s+четвертью(?![а-яё])/g, '$1.25');
    ru(/(\d+)\s+и\s+четверть(?![а-яё])/g, '$1.25');
    s = s.replaceAll('полтора', '1.5').replaceAll('полкило', '0.5 кило')
      .replace(/пол\s*кило(?:грамма|грамм)?/g, '0.5 кило')
      .replace(/четверть\s+кило(?:грамма|грамм)?/g, '0.25 кило');
    const unit = '(?:кг|кило(?:грамм(?:а|ов)?)?|г|грамм(?:а|ов)?|тонн(?:ы|а)?)';
    ru(new RegExp('(\\d+)\\s+(?:и\\s+)?(\\d)\\s*(' + unit + ')(?![а-яё])', 'g'), '$1.$2 $3');
    ru(/(\d+)\s+и\s+(\d)(?!\d)(?!\s*(?:голов|штук|таблет|капсул|доз|раз|дн|недел|месяц|лет))/g, '$1.$2');
    return s;
  }

  /* ---------- животное ---------- */
  // PWA-фикс: матч только по границам слов — «который» ≠ кот.
  const ANIMALS = {
    'КРС': ['крс', 'корова', 'коровы', 'корове', 'корову', 'коровой', 'бык', 'быка', 'быку', 'быком', 'теленок', 'телёнок', 'теленка', 'телёнка', 'теленку', 'телёнку', 'телка', 'тёлка', 'телки', 'тёлки', 'скот', 'скота', 'скоту', 'бурёнка', 'буренка', 'крупный рогатый', 'рогатый скот'],
    'МРС': ['овца', 'овцы', 'овце', 'овцу', 'овцой', 'баран', 'барана', 'барану', 'бараном', 'ягненок', 'ягнёнок', 'ягненка', 'ягнёнка', 'коза', 'козы', 'козе', 'козу', 'козой', 'козел', 'козёл', 'козла', 'козлу', 'козленок', 'козлёнок', 'мрс', 'мелкий рогатый'],
    'Лошади': ['лошадь', 'лошади', 'лошадью', 'конь', 'коня', 'коню', 'конём', 'пони', 'жеребенок', 'жеребёнок', 'жеребенка', 'жеребёнка', 'мерин', 'мерина', 'кобыла', 'кобылы', 'кобыле', 'кобылу', 'жеребец', 'жеребца'],
    'Свиньи': ['свинья', 'свиньи', 'свинье', 'свинью', 'свиньей', 'свин', 'хряк', 'хряка', 'хряку', 'поросенок', 'поросёнок', 'поросенка', 'поросёнка', 'кабан', 'кабана', 'кабану'],
    'Птица': ['птица', 'птицы', 'птице', 'птицу', 'птицей', 'птичья', 'курица', 'курицы', 'курице', 'курицу', 'куры', 'кур', 'курам', 'петух', 'петуха', 'петуху', 'цыпленок', 'цыплёнок', 'утка', 'утки', 'утке', 'утку', 'гусь', 'гуся', 'гусем', 'индейка', 'индейки', 'индюку', 'индюшат'],
    'Собаки': ['собака', 'собаки', 'собаке', 'собаку', 'собакой', 'пёс', 'пес', 'пса', 'псу', 'псом', 'щенок', 'щенка', 'щенку', 'кобель', 'кобеля', 'сука', 'суки', 'суке'],
    'Кошки': ['кошка', 'кошки', 'кошке', 'кошку', 'кошкой', 'кот', 'кота', 'коту', 'котом', 'котёнок', 'котенок', 'котенка', 'котёнка', 'киса', 'кисы', 'мурка', 'кошачий'],
    'Кролики': ['кролик', 'кролика', 'кролику', 'кролики', 'кроликов', 'крольчиха', 'крольчонок', 'нутрия', 'песец', 'лиса', 'лисы', 'лису', 'лисица', 'соболь', 'хорек', 'хорь', 'норка', 'шиншилла', 'пушной зверь', 'пушные звери'],
  };
  const containsWord = (lower, w) => wordRe(w).test(lower);
  function findAnimal(text) {
    const lower = text.toLowerCase();
    for (const [sp, keys] of Object.entries(ANIMALS))
      for (const k of keys)
        if (k.includes(' ') ? lower.includes(k) : containsWord(lower, k)) return sp;
    return null;
  }

  /* ---------- пол, беременность ---------- */
  const FEMALE = ['самка', 'самки', 'самке', 'самку', 'самкой', 'женский', 'девочка', 'беремен', 'сукотн', 'стельн', 'яжереб', 'жеребая', 'супорос', 'суягн'];
  const MALE = ['самец', 'самца', 'самцу', 'мужской', 'мальчик'];
  function findGender(text) {
    const lower = text.toLowerCase();
    if (FEMALE.some((k) => lower.includes(k))) return 'female';
    if (MALE.some((k) => lower.includes(k))) return 'male';
    for (const [sp, keys] of Object.entries(ANIMALS)) { /* пол из вида */ }
    if (containsWord(lower, 'корова') || containsWord(lower, 'кобыла') || containsWord(lower, 'овца') || containsWord(lower, 'коза') || containsWord(lower, 'свиноматка') || containsWord(lower, 'сука') || containsWord(lower, 'кошка') || containsWord(lower, 'курица') || containsWord(lower, 'утка') || containsWord(lower, 'гусыня') || containsWord(lower, 'индейка')) return 'female';
    if (containsWord(lower, 'бык') || containsWord(lower, 'конь') || containsWord(lower, 'баран') || containsWord(lower, 'козел') || containsWord(lower, 'хряк') || containsWord(lower, 'кобель') || containsWord(lower, 'кот') || containsWord(lower, 'петух')) return 'male';
    return null;
  }
  function findPregnancy(text) {
    const lower = text.toLowerCase();
    const has = (ws) => ws.some((w) => lower.includes(w));
    if (has(['не беремен', 'не стельн', 'не супорос', 'пустая'])) return 'notPregnant';
    if (has(['лактирующ', 'кормящ', 'подсосн', 'лактаци'])) return 'lactating';
    if (has(['первая треть', 'первый триместр', 'ранний срок'])) return 'early';
    if (has(['третья треть', 'третий триместр', 'поздний срок', 'на сносях', 'глубоко стельн'])) return 'late';
    if (has(['вторая треть', 'второй триместр', 'середина'])) return 'mid';
    if (has(['беремен', 'стельн', 'супорос', 'жеребая', 'котная', 'щенная', 'суягн'])) return 'mid';
    return null;
  }

  /* ---------- возраст ---------- */
  function findAge(text) {
    const lower = text.toLowerCase();
    let m = lower.match(/(\d+)\s*(?:лет|год|года|году)(?![а-яё])/);
    if (m) { const y = +m[1]; if (y > 0 && y < 50) return { months: y * 12, text: `${y} ${plural(y, 'год', 'года', 'лет')}` }; }
    m = lower.match(/(\d+)\s*(?:месяц|месяца|месяцев|мес)(?![а-яё])/);
    if (m) { const n = +m[1]; if (n > 0 && n < 600) return { months: n, text: `${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}` }; }
    m = lower.match(/(\d+)\s*(?:недел|неделю|недели|нед)(?![а-яё])/);
    if (m) { const n = +m[1]; if (n > 0 && n < 200) return { months: Math.round(n / 4.33), text: `${n} ${plural(n, 'неделя', 'недели', 'недель')}` }; }
    if (hasAny(lower, ['щенок', 'котёнок', 'котенок', 'теленок', 'телёнок', 'поросенок', 'жеребенок'])) return { months: 6, text: 'молодой (до года)' };
    return null;
  }
  const hasAny = (s, ws) => ws.some((w) => s.includes(w));
  const plural = (n, one, few, many) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many; };

  /* ---------- вес ---------- */
  // PWA-фиксы: юнит из матча; возраст/поголовье весом не считаются.
  function parseWeight(text) {
    const lower = text.toLowerCase();
    const units = [[/(\d+(?:[.,]\d+)?)\s*(?:килограмм|килограммов|кило|кг|kg)(?![а-яё])/g, 1],
      [/(\d+(?:[.,]\d+)?)\s*(?:тонн|тонны|тонна|тонну)(?![а-яё])/g, 1000],
      [/(\d+(?:[.,]\d+)?)\s*(?:грамм|граммов|грамма|гр)(?![а-яё])/g, 0.001],
      [/(\d+(?:[.,]\d+)?)\s*г(?![а-яё])/g, 0.001]];
    for (const [re, k] of units) {
      const m = re.exec(lower);
      if (m) {
        const w = parseFloat(m[1].replace(',', '.')) * k;
        if (w > 0 && (k === 1 ? w < 2000 : true)) return w;
      }
    }
    const bare = lower.match(/(?:вес|весит|масса|весом)\s*(\d+(?:[.,]\d+)?)/);
    if (bare) {
      const w = parseFloat(bare[1].replace(',', '.'));
      if (w > 0 && w < 2000) return w;
    }
    // PWA: голое число — вес, только если в контексте ±20 символов есть
    // «вес/кг»-маркеры и НЕТ слов возраста/поголовья («голов», «лет»…).
    for (const m of lower.matchAll(/(\d+(?:[.,]\d+)?)/g)) {
      const n = parseFloat(m[1].replace(',', '.'));
      if (!(n > 0) || n >= 2000) continue;
      const ctx = lower.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20);
      if (hasAny(ctx, ['голов', 'штук', 'раз', 'лет', 'год', 'месяц', 'недел', 'доз'])) continue;
      if (hasAny(ctx, ['вес', 'кг', 'кило', 'грамм', 'масс', 'тяжел']) || !hasAny(lower, ['раз', 'голов', 'лет', 'месяц']))
        return n;
    }
    return null;
  }

  /* ---------- поголовье ---------- */
  function parseHerd(text) {
    const lower = text.toLowerCase();
    for (const re of [/(?:стадо|группа|табун|отара|поголовье)\s*(\d+)/, /(\d+)\s*(?:голов(?:ы|а)?|штук(?:и|а)?|животных)(?![а-яё])/]) {
      const m = re.exec(lower);
      if (m) { const n = +m[1]; if (n > 0 && n < 100000) return n; }
    }
    return null;
  }

  /* ---------- препарат: словарь алиасов + fuzzy по индексу ---------- */
  const DRUG_ALIASES = {
    'энрофлоксацин': ['энрофлоксацин', 'энрофлокс', 'энрофлон', 'байтрил', 'энромаг', 'энроксол'],
    'марбофлоксацин': ['марбофлоксацин', 'марбоцил', 'марбокил'],
    'амоксициллин': ['амоксициллин', 'амоксил', 'амоксиклав', 'синулокс', 'кламоксил', 'амоксогард', 'амоксицилин'],
    'ампициллин': ['ампициллин', 'ампицил', 'ампиокс'],
    'бензилпенициллин': ['бензилпенициллин', 'пенициллин', 'бициллин'],
    'цефтиофур': ['цефтиофур', 'экзенел', 'наксель'],
    'цефтриаксон': ['цефтриаксон', 'лендацин', 'роцефин'],
    'тилозин': ['тилозин', 'тилан', 'фармазин'],
    'тилмикозин': ['тилмикозин', 'микотил'],
    'линкомицин': ['линкомицин', 'линкоцин'],
    'окситетрациклин': ['окситетрациклин', 'террамицин', 'тетрациклин'],
    'доксициклин': ['доксициклин', 'вибрамицин', 'доксивет'],
    'гентамицин': ['гентамицин', 'гентам', 'гарамицин'],
    'стрептомицин': ['стрептомицин'],
    'флорфеникол': ['флорфеникол', 'флуникол', 'нуфлор'],
    'хлорамфеникол': ['хлорамфеникол', 'левомицетин'],
    'ивермектин': ['ивермектин', 'ивермек', 'баймек', 'новомек'],
    'празиквантел': ['празиквантел', 'празицид', 'дронцит'],
    'толтразурил': ['толтразурил', 'байкокс', 'стоп кокцид', 'стоп-кокцид'],
    'фенбендазол': ['фенбендазол', 'панакур'],
    'альбендазол': ['альбендазол', 'немозол'],
    'мелоксикам': ['мелоксикам', 'мелоксидил', 'метакам', 'локсиком'],
    'кетопрофен': ['кетопрофен', 'кетофен', 'кетонал'],
    'карпрофен': ['карпрофен', 'римадил', 'норокарп'],
    'флуниксин': ['флуниксин', 'флунекс'],
    'дексаметазон': ['дексаметазон', 'дексамет', 'дексафорт'],
    'преднизолон': ['преднизолон'],
    'кетамин': ['кетамин', 'калипсол'],
    'ксилазин': ['ксилазин', 'ромпун', 'ксиланит'],
    'лидокаин': ['лидокаин', 'ксикаин', 'лигнокаин'],
    'диазепам': ['диазепам', 'валиум', 'реланиум'],
    'мидазолам': ['мидазолам', 'дормикум'],
    'маропитант': ['маропитант', 'серения', 'мариния'],
    'метоклопрамид': ['метоклопрамид', 'церукал', 'реглан'],
    'фуросемид': ['фуросемид', 'лазикс'],
    'дифенгидрамин': ['дифенгидрамин', 'димедрол'],
    'гамавит': ['гамавит'],
    'катозал': ['катозал', 'бутофан'],
    'окситоцин': ['окситоцин'],
    'инсулин': ['инсулин', 'лантус', 'протафан'],
    'фипронил': ['фипронил', 'барс', 'фронтлайн', 'фиприст'],
    'селамектин': ['селамектин', 'стронгхолд', 'революшн'],
    'моксидектин': ['моксидектин', 'адвокейт'],
    'декстометидин': ['детомидин', 'домоседан', 'медетомидин', 'домитор'],
  };
  function levenshtein(a, b) {
    if (a.length < b.length) [a, b] = [b, a];
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 0; i < a.length; i++) {
      const cur = [i + 1];
      for (let j = 0; j < b.length; j++)
        cur.push(Math.min(prev[j + 1] + 1, cur[j] + 1, prev[j] + (a[i] === b[j] ? 0 : 1)));
      prev = cur;
    }
    return prev[b.length];
  }

  /** Возвращает {drug, matches[]} — hits по индексу VV.S. */
  function findDrug(text, sel) {
    const lower = text.toLowerCase();
    // 1) алиасы (word-aware для коротких)
    const aliasHits = [];
    for (const [inn, keys] of Object.entries(DRUG_ALIASES))
      for (const k of keys)
        if (k.includes(' ') ? lower.includes(k) : (k.length <= 4 ? containsWord(lower, k) : lower.includes(k)))
          aliasHits.push(inn);
    if (aliasHits.length) {
      const matches = pickByInn(aliasHits, sel);
      if (matches.length) return { drug: matches[0], matches, viaAlias: aliasHits[0] };
    }
    // 2) fuzzy: слово ввода vs слова названий из индекса
    const words = lower.replace(/[^\w\sа-яё-]/g, ' ').split(/\s+/).filter((w) => w.length >= 4);
    let best = null, bestScore = 0, bestWord = '';
    for (const w of words) {
      for (const hit of VV.search(w, sel, 6)) {
        const name = hit[2];
        for (const dw of name.toLowerCase().replace(/[®(),\d.]/g, ' ').split(/\s+/).filter((x) => x.length >= 4)) {
          let dist = levenshtein(dw, w);
          const threshold = dw.length >= 8 ? 3 : 2;
          if (dw.length >= 5 && w.length >= 5 && (dw.startsWith(w) || w.startsWith(dw))) dist = 0;
          else if (dist > threshold) continue;
          const score = Math.min(dw.length, w.length) * 10 - dist * 15;
          if (score > bestScore) { bestScore = score; best = name; bestWord = dw; }
        }
      }
    }
    if (best) {
      const exact = VV.search(best, sel, 3);
      // Элемент search: [score, id, name, inn] — id на индексе 1, а не 0.
      return { drug: exact[0] && VV.S.byId.get(exact[0][1]), matches: exact.map((h) => VV.S.byId.get(h[1])).filter(Boolean), viaAlias: bestWord };
    }
    return null;
  }
  function pickByInn(inns, sel) {
    const out = [];
    for (const inn of inns) {
      for (const [id, name, drugInn] of VV.S.index) {
        if (!drugInn || !VV.looseKey(drugInn).includes(VV.looseKey(inn))) continue;
        if (!sel || (drugInn && VV.S.byId.get(id))) out.push(id);
      }
    }
    return [...new Set(out)].slice(0, 12).map((id) => VV.S.byId.get(id)).filter(Boolean);
  }

  /* ---------- полный разбор фразы ---------- */
  function parse(input, sel) {
    const t = normalizeNumbers(input);
    return {
      raw: input, text: t,
      animal: findAnimal(t),
      gender: findGender(t),
      age: findAge(t),
      weight: parseWeight(t),
      herd: parseHerd(t),
      pregnancy: findPregnancy(t),
      drug: findDrug(t, sel),
    };
  }

  /* ---------- распознавание и озвучка ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, recActive = false, wantListening = false, recGeneration = 0;
  let synthReady = false;
  const speakGuard = { n: 0 };
  let onResult = null, onPartial = null, onError = null, onState = null;
  let deferredText = null, lastSpoken = '';

  function supported() { return !!SR; }

  function start() {
    if (!SR) { onError?.('Браузер не поддерживает распознавание речи. Safari 14.5+ / Chrome.'); return; }
    wantListening = true;
    openRec();
  }
  function stop() { wantListening = false; try { rec?.stop(); } catch (_) {} recActive = false; onState?.(false); }

  function openRec() {
    if (recActive || !wantListening) return;
    const gen = ++recGeneration;
    rec = new SR();
    rec.lang = 'ru-RU';
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recActive = true;
    onState?.(true);
    rec.onresult = (e) => {
      let finalText = '', partial = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript; else partial += r[0].transcript;
      }
      if (partial && onPartial) onPartial(partial);
      if (finalText) handleFinal(finalText.trim(), gen);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      onError?.(e.error === 'not-allowed' ? 'Нет доступа к микрофону — разрешите в настройках Safari' : `Ошибка распознавания: ${e.error}`);
    };
    rec.onend = () => {
      recActive = false;
      onState?.(false);
      // Hands-free: пока пользователь хочет слушать и не звучит озвучка — рестарт.
      setTimeout(() => { if (wantListening && !speakGuard.n) openRec(); }, 400);
    };
    try { rec.start(); } catch (e) { recActive = false; onState?.(false); }
  }

  function handleFinal(text, gen) {
    if (gen !== recGeneration) return;
    if (speakGuard.n) { deferredText = text; return; } // эхо-защита: фраза во время озвучки
    dispatch(text);
  }

  function dispatch(text) {
    const cmd = parseCommand(text);
    if (cmd) { onResult?.({ command: cmd, text }); return; }
    onResult?.({ text });
  }
  function phraseHasDrug(text) {
    const lower = text.toLowerCase();
    for (const keys of Object.values(DRUG_ALIASES))
      for (const k of keys)
        if (k.includes(' ') ? lower.includes(k) : (k.length <= 4 ? containsWord(lower, k) : lower.includes(k))) return true;
    return false;
  }

  function flushDeferred() {
    const t = deferredText; deferredText = null;
    if (t && !looksLikeEcho(t)) dispatch(t);
  }
  function looksLikeEcho(text) {
    const tok = (s) => new Set(s.toLowerCase().replaceAll('ё', 'е').replace(/[^а-яa-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3));
    const spoken = tok(lastSpoken), heard = tok(text);
    if (!spoken.size || !heard.size) return false;
    let overlap = 0; for (const w of heard) if (spoken.has(w)) overlap++;
    return overlap >= 2 && overlap / heard.size >= 0.6;
  }

  function speak(text, opts = {}) {
    if (!text) return Promise.resolve();
    lastSpoken = text;
    return new Promise((resolve) => {
      try {
        // Останавливаем распознавание на время озвучки (микрофон — общий ресурс).
        if (recActive) { try { rec.stop(); } catch (_) {} }
        const u = new SpeechSynthesisUtterance(text.replace(/\n+/g, '. ').replace(/\s+/g, ' '));
        u.lang = 'ru-RU';
        u.rate = opts.rate ?? 0.95;
        const voices = speechSynthesis.getVoices();
        const ru = voices.find((v) => v.lang?.toLowerCase().startsWith('ru'));
        if (ru) u.voice = ru;
        speakGuard.n++;
        let done = false;
        const finish = () => {
          if (done) return; done = true;
          speakGuard.n = Math.max(0, speakGuard.n - 1);
          if (!speakGuard.n) { if (wantListening) openRec(); flushDeferred(); }
          resolve();
        };
        u.onend = finish; u.onerror = finish;
        // Страховка: некоторые сборки iOS не вызывают onend.
        const cap = Math.max(4000, text.length * 120);
        setTimeout(finish, cap);
        speechSynthesis.speak(u);
      } catch (e) { speakGuard.n = Math.max(0, speakGuard.n - 1); resolve(); }
    });
  }
  function stopSpeaking() {
    try { speechSynthesis.cancel(); } catch (_) {}
    speakGuard.n = 0;
    flushDeferred();
  }
  // iOS: speechSynthesis просыпается только после пользовательского жеста.
  function warmupSpeech() {
    if (synthReady) return;
    synthReady = true;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0; speechSynthesis.speak(u);
      speechSynthesis.getVoices();
      speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
    } catch (_) {}
  }

  return { supported, start, stop, speak, stopSpeaking, warmupSpeech, parse, parseCommand, onResult: (f) => (onResult = f), onPartial: (f) => (onPartial = f), onError: (f) => (onError = f), onState: (f) => (onState = f), isListening: () => recActive, get speakGuard() { return speakGuard; } };
})();
window.Voice = Voice;
