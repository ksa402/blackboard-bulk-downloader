/**
 * Shared popup behaviour: language, text direction, support link and version.
 * This file is identical in every extension.
 *
 * A popup offers the languages its dictionary has: two languages get a toggle button,
 * more get a list. The browser language is used until the user picks one.
 * A panel shown inside a web page passes its shadow root as the third part of the page it owns.
 */
(function () {
  'use strict';

  const SUPPORT_URL = 'https://buymeacoffee.com/ksa402';
  const NAMES = {
    ar: 'العربية',
    bn: 'বাংলা',
    en: 'English',
    de: 'Deutsch',
    es: 'Español',
    fa: 'فارسی',
    fil: 'Filipino',
    fr: 'Français',
    hi: 'हिन्दी',
    id: 'Indonesia',
    it: 'Italiano',
    ja: '日本語',
    ko: '한국어',
    pt: 'Português',
    pt_BR: 'Português',
    ru: 'Русский',
    tr: 'Türkçe',
    ur: 'اردو',
    zh: '简体中文',
    zh_CN: '简体中文',
  };
  const SUPPORT = {
    ar: 'ادعم المطوّر',
    bn: 'ডেভেলপারকে সহায়তা করুন',
    en: 'Support the developer',
    de: 'Entwickler unterstützen',
    es: 'Apoyar al desarrollador',
    fa: 'حمایت از توسعه‌دهنده',
    fil: 'Suportahan ang developer',
    fr: 'Soutenir le développeur',
    hi: 'डेवलपर का समर्थन करें',
    id: 'Dukung pengembang',
    it: 'Sostieni lo sviluppatore',
    ja: '開発者を支援',
    ko: '개발자 후원',
    pt: 'Apoiar o desenvolvedor',
    pt_BR: 'Apoiar o desenvolvedor',
    ru: 'Поддержать разработчика',
    tr: 'Geliştiriciyi destekle',
    ur: 'ڈویلپر کی مدد کریں',
    zh: '支持开发者',
    zh_CN: '支持开发者',
  };
  const RIGHT_TO_LEFT = ['ar', 'fa', 'ur', 'he'];

  let dictionary = {};
  let languages = ['ar', 'en'];
  let language = 'en';
  let changed = () => {};

  // where the panel lives, and where the user's choice is kept
  let scope = document;
  let host = document.documentElement;
  let saved = {
    get: () => localStorage.getItem('ui_lang'),
    set(code) {
      localStorage.setItem('ui_lang', code);
      globalThis.chrome?.storage?.local.set({ uiLang: code });
    },
  };

  /** The offered language that fits a code such as "ar-SA" or "pt-BR", or null. */
  function match(code) {
    if (!code) return null;
    const wanted = String(code).toLowerCase().replace('-', '_');
    const base = wanted.split('_')[0];
    return (
      languages.find((l) => l.toLowerCase() === wanted) ||
      languages.find((l) => l.toLowerCase().split('_')[0] === base) ||
      null
    );
  }

  const chosen = () => match(saved.get());
  const browserLanguage = () => globalThis.chrome?.i18n?.getUILanguage?.() || navigator.language;

  function t(key, ...args) {
    const value = dictionary[language]?.[key] ?? dictionary.en?.[key] ?? key;
    return typeof value === 'function' ? value(...args) : value;
  }

  function apply() {
    host.lang = language.replace('_', '-');
    host.dir = RIGHT_TO_LEFT.includes(language) ? 'rtl' : 'ltr';
    scope.querySelectorAll('[data-t]').forEach((el) => (el.textContent = t(el.dataset.t)));
    scope
      .querySelectorAll('[data-t-placeholder]')
      .forEach((el) => (el.placeholder = t(el.dataset.tPlaceholder)));
    scope.querySelectorAll('[data-ui="lang"]').forEach((el) => {
      if (el.tagName === 'SELECT') el.value = language;
      else el.textContent = NAMES[language === 'ar' ? 'en' : 'ar'];
    });
    scope.querySelectorAll('[data-ui="support-text"]').forEach((el) => {
      el.textContent = SUPPORT[language] || SUPPORT.en;
    });
    if (scope === document) document.title = t('title');
    changed(language);
  }

  /** Only a choice the user made is saved; content scripts read it from extension storage. */
  function choose(code) {
    language = match(code) || language;
    saved.set(language);
    apply();
  }

  window.UI = {
    t,
    get language() {
      return language;
    },
    /** Follow a detected language (for example the page's) unless the user has picked one. */
    suggest(code) {
      const next = match(code);
      if (!chosen() && next && next !== language) {
        language = next;
        apply();
      }
    },
    /** Show a language chosen somewhere else (the popup, for a panel inside a page). */
    use(code) {
      const next = match(code);
      if (next && next !== language) {
        language = next;
        apply();
      }
    },
    start(words, onChange, preferred, embed) {
      if (embed) ({ root: scope, host, saved } = embed);
      dictionary = words;
      languages = Object.keys(words);
      changed = onChange || changed;
      language = chosen() || match(preferred) || match(browserLanguage()) || 'en';

      scope.querySelectorAll('[data-ui="lang"]').forEach((el) => {
        if (el.tagName === 'SELECT') {
          el.replaceChildren(...languages.map((code) => new Option(NAMES[code] || code, code)));
          el.addEventListener('change', () => choose(el.value));
        } else {
          el.addEventListener('click', () => choose(language === 'ar' ? 'en' : 'ar'));
        }
      });
      scope.querySelectorAll('[data-ui="support"]').forEach((link) => (link.href = SUPPORT_URL));
      const version = globalThis.chrome?.runtime?.getManifest?.().version;
      scope
        .querySelectorAll('[data-ui="version"]')
        .forEach((el) => (el.textContent = version ? `v${version}` : ''));
      apply();
    },
  };
})();
