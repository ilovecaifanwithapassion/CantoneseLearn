/**
 * Reusable Cantonese Pronunciation Audio Helper
 * Handles:
 *  1. Optional audio file URL (<audio> element, promise rejection, reset currentTime)
 *  2. Web Speech API (speechSynthesis) with async voiceschanged + zh-HK/yue-HK fallback
 *  3. Chromium cancel-then-speak race condition fix (short delay after cancel)
 *  4. Rapid click debouncing & visible speaker button loading/playing/error states
 */
(function () {
  'use strict';

  let voicesReady = false;
  let cachedVoice = null;
  let activeAudioEl = null;
  let speakTimer = null;
  let activeBtn = null;
  let safetyTimer = null;

  function pickCantoneseVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;

    voicesReady = true;
    const lower = (s) => (s || '').toLowerCase();

    cachedVoice =
      voices.find(v => lower(v.lang) === 'zh-hk' || lower(v.lang) === 'yue-hk') ||
      voices.find(v =>
        lower(v.name).includes('hong kong') ||
        lower(v.name).includes('cantonese') ||
        lower(v.name).includes('sin-ji') ||
        lower(v.name).includes('sinji')
      ) ||
      voices.find(v => lower(v.lang).startsWith('zh-tw')) ||
      voices.find(v => lower(v.lang).startsWith('zh')) ||
      null;

    return cachedVoice;
  }

  if ('speechSynthesis' in window) {
    pickCantoneseVoice();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', pickCantoneseVoice);
    } else if ('onvoiceschanged' in window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = pickCantoneseVoice;
    }
  }

  function clearBtnState(btn) {
    if (!btn) return;
    btn.classList.remove('is-loading', 'is-playing', 'is-error');
  }

  function setBtnState(btn, state) {
    if (activeBtn && activeBtn !== btn) {
      clearBtnState(activeBtn);
    }
    if (!btn) return;
    activeBtn = btn;
    clearBtnState(btn);
    if (state) btn.classList.add(state);
  }

  function notifyError(msg) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, '🔇');
    }
  }

  function stopCurrentAudio() {
    if (speakTimer) {
      clearTimeout(speakTimer);
      speakTimer = null;
    }
    if (safetyTimer) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    if (activeAudioEl) {
      try {
        activeAudioEl.pause();
        activeAudioEl.currentTime = 0;
      } catch (e) {}
      activeAudioEl = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }
    if (activeBtn) {
      clearBtnState(activeBtn);
    }
  }

  function speakWithSynthesis(text, rate, btn) {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      setBtnState(btn, 'is-error');
      notifyError('No pronunciation audio available in this browser.');
      setTimeout(() => clearBtnState(btn), 1600);
      return;
    }

    // Re-check voices in case voiceschanged fired or voices populated lazily
    const voice = cachedVoice || pickCantoneseVoice();

    // Small delay after speechSynthesis.cancel() avoids Chromium silently dropping the utterance
    speakTimer = setTimeout(() => {
      try {
        const utterance = new SpeechSynthesisUtterance(String(text || '').trim());
        utterance.lang = 'zh-HK';
        utterance.rate = rate;
        if (voice) utterance.voice = voice;

        utterance.onstart = () => setBtnState(btn, 'is-playing');
        utterance.onend = () => {
          clearBtnState(btn);
          if (safetyTimer) clearTimeout(safetyTimer);
        };
        utterance.onerror = (err) => {
          // Ignore 'interrupted' / 'canceled' caused by clicking another word quickly
          if (err && (err.error === 'interrupted' || err.error === 'canceled')) {
            clearBtnState(btn);
            return;
          }
          setBtnState(btn, 'is-error');
          notifyError('Could not play pronunciation audio.');
          setTimeout(() => clearBtnState(btn), 1600);
        };

        // Safety fallback if browser speechSynthesis never fires onend
        safetyTimer = setTimeout(() => clearBtnState(btn), 6000);

        window.speechSynthesis.speak(utterance);

        // Some browsers do not fire onstart reliably for short syllables
        if (!voicesReady && !voice) {
          setBtnState(btn, 'is-playing');
        }
      } catch (e) {
        setBtnState(btn, 'is-error');
        notifyError('Pronunciation playback failed.');
        setTimeout(() => clearBtnState(btn), 1600);
      }
    }, 45);
  }

  /**
   * Play Cantonese pronunciation with fallback chain:
   *   audioUrl (if provided) -> speechSynthesis (zh-HK) -> toast error message
   */
  window.playPronunciation = function (text, options = {}) {
    const cleanText = String(text || '').trim();
    const rate = typeof options.rate === 'number' ? options.rate : 0.88;
    const audioUrl = options.audioUrl || null;
    let btn = options.button || null;

    if (!btn && typeof window.event !== 'undefined' && window.event && window.event.target) {
      const target = window.event.target;
      if (target && typeof target.closest === 'function') {
        btn = target.closest('.speaker-btn, button');
      }
    }

    if (!cleanText && !audioUrl) {
      notifyError('No audio available for this word.');
      return;
    }

    stopCurrentAudio();
    setBtnState(btn, 'is-loading');

    if (audioUrl) {
      const audio = new Audio();
      audio.preload = 'auto';
      audio.src = audioUrl;
      audio.currentTime = 0;
      activeAudioEl = audio;

      audio.onended = () => clearBtnState(btn);
      audio.onerror = () => {
        activeAudioEl = null;
        speakWithSynthesis(cleanText, rate, btn);
      };

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => setBtnState(btn, 'is-playing'))
          .catch(() => {
            activeAudioEl = null;
            speakWithSynthesis(cleanText, rate, btn);
          });
      } else {
        setBtnState(btn, 'is-playing');
      }
      return;
    }

    speakWithSynthesis(cleanText, rate, btn);
  };

  // Backwards-compatible alias used across existing inline handlers
  window.speakText = function (text, rate = 0.88, btn = null) {
    return window.playPronunciation(text, { rate, button: btn });
  };
})();
