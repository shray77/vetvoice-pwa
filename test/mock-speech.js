/* E2E-харнесс: моки Web Speech API для проверки голосового цикла без микрофона.
 * Подключается в test/e2e-voice.html ДО js/*.js: voice.js при исполнении
 * захватывает window.SpeechRecognition — подменить после загрузки нельзя.
 * Управление: window.__sayNext('фраза') — «микрофон произносит» фразу;
 * window.__spoken[] — лог озвучки (TTS). */
(() => {
  'use strict';
  if (window.__voiceMockInstalled) return;
  window.__voiceMockInstalled = true;

  const queue = [];
  window.__sayNext = (phrase) => queue.push(phrase);

  class FakeSR {
    constructor() { this.lang = ''; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1; }
    // Живой SR держит сессию открытой, пока нет фразы: мок с пустой очередью
    // тоже висит «в прослушивании» (poll), а не гасит onend сразу.
    start() { this.__poll = setInterval(() => this.__drain(), 30); }
    __drain() {
      if (!queue.length) return;
      clearInterval(this.__poll);
      const phrase = queue.shift();
      this.onresult && this.onresult({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: phrase } }],
      });
      // после финальной фразы живой SR (continuous=false) закрывает сессию
      const end = () => { clearInterval(this.__poll); this.onend && this.onend(); };
      setTimeout(end, 60);
    }
    stop() { clearInterval(this.__poll); this.onend && this.onend(); }
  }
  // Обе точки входа: какой бы ни выбрал voice.js, будет мок.
  window.SpeechRecognition = FakeSR;
  window.webkitSpeechRecognition = FakeSR;

  window.__spoken = [];
  const synthImpl = {
    getVoices: () => [{ lang: 'ru-RU', name: 'Milena (mock)' }],
    speak(u) { window.__spoken.push(String(u.text || u.textContent || '')); u.onend && setTimeout(u.onend, 5); },
    cancel() {},
  };
  // speechSynthesis в части браузеров read-only: window.speechSynthesis = X
  // молча игнорируется. Обход — defineProperty с configurable: true.
  try { window.speechSynthesis = synthImpl; } catch (_) {}
  if (!(window.speechSynthesis && window.speechSynthesis.getVoices()[0] && window.speechSynthesis.getVoices()[0].name.includes('mock'))) {
    try { Object.defineProperty(window, 'speechSynthesis', { value: synthImpl, configurable: true, writable: true }); } catch (_) {}
  }
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
})();
