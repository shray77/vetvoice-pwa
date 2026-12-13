# -*- coding: utf-8 -*-
"""Одноразовый патч app.js: порядок биндинга страниц, мёртвый код."""
import io

p = r"D:/Temp/opencode/vetvoice-pwa/js/app.js"
s = io.open(p, encoding="utf-8").read()
orig = s

def sub(a, b):
    global s
    assert a in s, "NOT FOUND: " + a[:80]
    s = s.replace(a, b)

# bindPage удалить целиком
sub("""  function bindPage() {
    const fns = { interactions, withdrawal, emergency, antidotes, diseases, fluid, history: historyPage, favorites: favoritesPage, about };
    // страницы уже отрендерены вместе с биндингами в замыканиях
    if (currentPage === 'history' || currentPage === 'favorites') {
      const f = currentPage === 'history' ? historyPage : favoritesPage;
      void f; void fnsw; function fnsw() {}
    }
    void fns;
  }

""", "")
sub("""    $('#app-title').textContent = ({ interactions: 'Взаимодействия', withdrawal: 'Каренция', emergency: 'Неотложные состояния', antidotes: 'Антидоты', diseases: 'Болезни', fluid: 'Инфузионная терапия', history: 'История', favorites: 'Избранное', about: 'О приложении' })[title] || 'VetVoice';
    bindPage();
  }""", """    $('#app-title').textContent = ({ interactions: 'Взаимодействия', withdrawal: 'Каренция', emergency: 'Неотложные состояния', antidotes: 'Антидоты', diseases: 'Болезни', fluid: 'Инфузионная терапия', history: 'История', favorites: 'Избранное', about: 'О приложении' })[title] || 'VetVoice';
  }""")

# interactions
sub("""    return searchBox('препарат…', 'q-inter') + `<div id="out"></div>
      <script>0</script>` ;
    function render(q) {""", """    const html = searchBox('препарат…', 'q-inter') + '<div id="out"></div>';
    function render(q) {""")
sub("""          ${p.recommendation ? `<div class="sub">→ ${esc(p.recommendation)}</div>` : ''}</div>`).join('') || '<div class="empty">Ничего не найдено</div>';
    }
    setTimeout(() => bindPageSearch('q-inter', render), 0);
  }""", """          ${p.recommendation ? `<div class="sub">→ ${esc(p.recommendation)}</div>` : ''}</div>`).join('') || '<div class="empty">Ничего не найдено</div>';
    }
    setTimeout(() => bindPageSearch('q-inter', render), 0);
    return html;
  }""")

# withdrawal
sub("""    return `${searchBox('МНН препарата…', 'q-wd')}
      <div class="chips" id="wd-animal">${animals.map((a) => `<button class="chip ${a === state.animal ? 'on' : ''}" data-wd="${a}">${a}</button>`).join('')}</div>
      <div id="out"></div>`;
    let sel = state.animal || 'КРС';
    function render(q) {""", """    let sel = state.animal || 'КРС';
    const html = `${searchBox('МНН препарата…', 'q-wd')}
      <div class="chips" id="wd-animal">${animals.map((a) => `<button class="chip ${a === state.animal ? 'on' : ''}" data-wd="${a}">${a}</button>`).join('')}</div>
      <div id="out"></div>`;
    function render(q) {""")
sub("""        b.onclick = () => { sel = b.dataset.wd; for (const x of document.querySelectorAll('[data-wd]')) x.classList.toggle('on', x === b); const q = document.getElementById('q-wd').value.trim().toLowerCase(); render(q); };
    }, 0);
  }""", """        b.onclick = () => { sel = b.dataset.wd; for (const x of document.querySelectorAll('[data-wd]')) x.classList.toggle('on', x === b); const q = document.getElementById('q-wd').value.trim().toLowerCase(); render(q); };
    }, 0);
    return html;
  }""")

# emergency / antidotes / diseases
for label, qid in (("состояние…", "q-em"), ("токсин или симптом…", "q-an"), ("болезнь…", "q-di")):
    a = "return searchBox('" + label + "', '" + qid + "') + '<div id=\"out\"></div>';"
    b = "const html = searchBox('" + label + "', '" + qid + "') + '<div id=\"out\"></div>';"
    sub(a, b)
for qid in ("q-em", "q-an", "q-di"):
    a = "setTimeout(() => bindPageSearch('" + qid + "', render), 0);\n  }"
    b = "setTimeout(() => bindPageSearch('" + qid + "', render), 0);\n    return html;\n  }"
    sub(a, b)

# history
sub("""    return state.history.length
      ? state.history.map""", """    const html = state.history.length
      ? state.history.map""")
sub("""          selectDrug(e.drugId);
        };
    }, 0);
  }""", """          selectDrug(e.drugId);
        };
    }, 0);
    return html;
  }""")

# favorites
sub("""    return ids.length
      ? ids.map""", """    const html = ids.length
      ? ids.map""")
sub("""      for (const b of document.querySelectorAll('[data-fav-open]')) b.onclick = () => { goHome(); selectDrug(+b.dataset.favOpen); };
      for (const b of document.querySelectorAll('[data-fav-del]')) b.onclick = () => { toggleFavorite(+b.dataset.favDel); showPage(favoritesPage(), 'favorites'); };
    }, 0);
  }""", """      for (const b of document.querySelectorAll('[data-fav-open]')) b.onclick = () => { goHome(); selectDrug(+b.dataset.favOpen); };
      for (const b of document.querySelectorAll('[data-fav-del]')) b.onclick = () => {
        toggleFavorite(+b.dataset.favDel);
        const h = favoritesPage();
        $('#page-body').innerHTML = h;
      };
    }, 0);
    return html;
  }""")

# about
sub("""      document.getElementById('btn-autospeak').onclick = (e) => {
        state.autoSpeak = !state.autoSpeak; store.set('autoSpeak', state.autoSpeak);
        e.target.classList.toggle('on', state.autoSpeak);
      };
    }, 0);
  }""", """      document.getElementById('btn-autospeak').onclick = (e) => {
        state.autoSpeak = !state.autoSpeak; store.set('autoSpeak', state.autoSpeak);
        e.target.classList.toggle('on', state.autoSpeak);
      };
    }, 0);
    return html;
  }""")

# мёртвый autoSpeak в renderResult
sub("""    if (state.autoSpeak && r.calc?.type === 'calc' && speakable && Voice.speakGuard.n === 0) autoSpeak();
    function autoSpeak() { /* после голосового ввода читает результат вслух */ }
""", "")

# others убрать
sub("""    dosePick: 'mid',
    drug: null, others: [],""", """    dosePick: 'mid',
    drug: null,""")
sub("""      dosePick: state.dosePick, others: state.others,""", """      dosePick: state.dosePick,""")
sub("""    // Пара для проверки взаимодействий: предыдущий препарат остаётся в others.
    state.others = state.others.filter((x) => x !== state.drug);
    recalc();""", """    recalc();""")
sub("""        const badge = calcOk ? '<span class="badge badge-calc">расчёт</span>' : '';
        const animalOk = !state.animal || !mask || true; // фильтр уже в search""", """        const badge = calcOk ? '<span class="badge badge-calc">расчёт</span>' : '';""")
sub("""      const mask = state.animal ? VV.animalBit(state.animal) : 0;
      const hits = VV.search(q, state.animal, 30);""", """      const hits = VV.search(q, state.animal, 30);""")

# автоозвучка после голосового разбора
sub("""    if (changed) Voice.speak('Принято');
  }""", """    if (changed && state.result?.calc?.type === 'calc') {
      const t = speechText(state.result);
      setTimeout(() => { if (t && Voice.speakGuard.n === 0) Voice.speak(t); }, 350);
    }
  }""")

# keepAwake: битая src-строка
sub("""    v.src = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAAsF1ZWFhM5YAAAA3dmVjegAAAAMAAwAA // упрощённый заглушка-поток не нужен: используем canvas-захват ниже';
    // Надёжнее — WebGL/canvas captureStream:
    try {""", """    try {""")

# кнопка параметров сворачивается
sub("""    $('#btn-params').onclick = () => { $('#params-extra').classList.toggle('hidden'); $('#btn-params').classList.toggle('hidden'); };""",
"""    $('#btn-params').onclick = () => {
      const hidden = $('#params-extra').classList.toggle('hidden');
      $('#btn-params').textContent = hidden ? 'Пол / беременность / возраст ▾' : 'Свернуть ▴';
    };""")

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("patched:", len(orig), "->", len(s))
