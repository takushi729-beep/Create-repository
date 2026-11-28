/**
 * 実家の卒論おたすけ部屋 - メインアプリケーションロジック（v4: 常時接続・じっくり思考AI固定版）
 */
(function () {
  const STORAGE_KEY = 'jikka_sotsuron_state_v1';

  const EMOTION_BADGES = {
    happy: '😊 わくわく！',
    curious: '🤔 んー？なんで？',
    amazed: '🤩 すっごーい！',
    thinking: '💡 なるほど…！',
    cheering: '🎉 いい感じ！！'
  };

  const NAME_PRESETS = {
    girl: ['ひなた', 'めい', 'こはる', 'ゆい'],
    boy: ['そうた', 'はる', 'ゆうま', 'りく']
  };

  const CALL_PRESETS = {
    male: ['お兄ちゃん', 'おじちゃん', 'にいちゃん'],
    female: ['お姉ちゃん', 'おばちゃん', 'ねえちゃん'],
    custom: ['お兄ちゃん', 'お姉ちゃん', 'おじちゃん', 'おばちゃん']
  };

  const defaultState = {
    hasCompletedOnboarding: false,
    profile: {
      userGender: 'male',
      buddyGender: 'girl',
      ageGroup: 'young',
      personality: 'genki',
      buddyName: 'ひなた',
      userCall: 'お兄ちゃん'
    },
    thesisTopic: '',
    draftText: '',
    messages: [],
    currentChoices: []
  };

  let state = loadState();
  let serverReady = false;
  let remainingDaily = 80;
  let isBusy = false;
  let pendingSendAfterInit = null;

  // 音声認識（完全トグル制御用）
  let recognition = null;
  let isMicActive = false;

  const els = {};

  function initDOMRefs() {
    const ids = [
      'open-buddy-config-btn',
      'header-buddy-avatar',
      'header-buddy-label',
      'bgm-toggle-btn',
      'bgm-toggle-icon',
      'bgm-toggle-text',
      'bgm-mode-select',
      'bgm-volume-range',
      'ai-quota-pill',
      'ai-status-dot',
      'ai-status-text',
      'autosave-status',
      'thesis-topic-input',
      'thesis-draft-textarea',
      'total-char-count',
      'download-txt-btn',
      'copy-draft-btn',
      'stage-buddy-avatar',
      'stage-emotion-badge',
      'stage-buddy-name',
      'stage-buddy-tags',
      'clear-chat-btn',
      'chat-timeline',
      'mic-live-banner',
      'mic-interim-text',
      'mic-toggle-btn',
      'mic-btn-icon',
      'mic-btn-label',
      'chat-input',
      'send-msg-btn',
      'onboarding-dialog',
      'close-onboarding-x',
      'preview-buddy-img',
      'preview-buddy-title',
      'preview-buddy-sample',
      'user-gender-options',
      'buddy-gender-options',
      'age-group-options',
      'personality-options',
      'buddy-name-input',
      'buddy-name-presets',
      'user-call-input',
      'user-call-presets',
      'save-buddy-btn',
      'owner-init-dialog',
      'owner-key-input',
      'owner-init-msg',
      'save-owner-key-btn',
      'toast-stack'
    ];
    ids.forEach((id) => {
      els[id] = document.getElementById(id);
    });
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(defaultState);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(defaultState),
        ...parsed,
        profile: {
          ...defaultState.profile,
          ...(parsed.profile || {})
        }
      };
    } catch (_) {
      return structuredClone(defaultState);
    }
  }

  function saveState(showTime = false) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      if (showTime && els['autosave-status']) {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        els['autosave-status'].textContent = `💾 保存 ${hh}:${mm}`;
      }
    } catch (_) {}
  }

  function getAvatarPath(profile) {
    const prefix = profile.buddyGender === 'girl' ? 'niece' : 'nephew';
    const suffix = profile.ageGroup === 'older' ? 'older' : 'young';
    return `./assets/${prefix}_${suffix}.jpg`;
  }

  function getBuddyHonorific(profile) {
    return profile.buddyGender === 'girl' ? `${profile.buddyName}ちゃん` : `${profile.buddyName}くん`;
  }

  function showToast(message) {
    const stack = els['toast-stack'];
    if (!stack) return;
    const item = document.createElement('div');
    item.className = 'toast-item';
    item.textContent = message;
    stack.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transition = 'opacity 0.25s ease';
      setTimeout(() => item.remove(), 260);
    }, 2700);
  }

  // =========================================================================
  // UIレンダリング
  // =========================================================================
  function renderAll() {
    renderBuddyUI();
    renderQuotaBadge();
    renderNotebook();
    renderMessages();
  }

  function renderBuddyUI() {
    const p = state.profile;
    const avatarSrc = getAvatarPath(p);
    const rel = p.buddyGender === 'girl' ? '姪っ子' : '甥っ子';
    const ageLabel = p.ageGroup === 'older' ? '高学年' : '低学年';
    const persShort =
      p.personality === 'genki' ? '元気系' : p.personality === 'nonbiri' ? 'のんびり系' : '知りたがり系';

    els['header-buddy-avatar'].src = avatarSrc;
    els['header-buddy-label'].textContent = `${rel}・${p.buddyName}（${ageLabel}）`;

    els['stage-buddy-avatar'].src = avatarSrc;
    els['stage-buddy-name'].textContent = getBuddyHonorific(p);
    els['stage-buddy-tags'].textContent = `${rel}・${ageLabel}・${persShort}`;
  }

  function renderQuotaBadge() {
    if (serverReady) {
      els['ai-status-dot'].classList.add('connected');
      els['ai-status-text'].textContent = `⚡ AI接続中（本日あと ${remainingDaily} 回）`;
      els['ai-quota-pill'].style.cursor = 'default';
    } else {
      els['ai-status-dot'].classList.remove('connected');
      els['ai-status-text'].textContent = '🛠️ 初回AIセットが必要です';
      els['ai-quota-pill'].style.cursor = 'pointer';
    }
  }

  function renderNotebook() {
    if (els['thesis-topic-input'].value !== state.thesisTopic) {
      els['thesis-topic-input'].value = state.thesisTopic || '';
    }
    if (els['thesis-draft-textarea'].value !== state.draftText) {
      els['thesis-draft-textarea'].value = state.draftText || '';
    }
    updateNotebookCounts();
  }

  function updateNotebookCounts() {
    const len = (state.draftText || '').length;
    els['total-char-count'].textContent = `${len.toLocaleString()} 文字`;
  }

  function triggerBuddyHop(emotionKey) {
    if (emotionKey && EMOTION_BADGES[emotionKey]) {
      els['stage-emotion-badge'].textContent = EMOTION_BADGES[emotionKey];
    }
    const img = els['stage-buddy-avatar'];
    img.classList.remove('bounce');
    void img.offsetWidth;
    img.classList.add('bounce');
  }

  function ensureWelcomeMessage() {
    if (state.messages.length > 0) return;
    const p = state.profile;
    const isYoung = p.ageGroup === 'young';
    const me = p.buddyGender === 'girl' ? 'わたし' : 'ぼく';
    const welcome = isYoung
      ? `${p.userCall}、おかえりー！！ 卒論のお話きくよ！ いまどんなこと書こうとしてるの？ まとまってなくても${me}におしえてー！`
      : `${p.userCall}、おかえり！ 卒論でちょっと手が止まってるんだって？ かっこいい言葉じゃなくていいから、いま考えてることざっくり聞かせてよ！`;

    state.messages.push({
      id: 'welcome-' + Date.now(),
      role: 'assistant',
      content: welcome,
      emotion: 'happy',
      noteIdea: ''
    });
    state.currentChoices = [
      'いま書いてるテーマを話すね！',
      'どこから書けばいいか迷ってる…'
    ];
    saveState();
  }

  function renderMessages() {
    const container = els['chat-timeline'];
    container.innerHTML = '';
    const avatarSrc = getAvatarPath(state.profile);

    state.messages.forEach((msg, index) => {
      const isLastMessage = index === state.messages.length - 1;
      const row = document.createElement('div');
      row.className = `msg-row ${msg.role}`;

      if (msg.role === 'assistant') {
        const img = document.createElement('img');
        img.className = 'msg-mini-avatar';
        img.src = avatarSrc;
        img.alt = state.profile.buddyName;
        row.appendChild(img);
      }

      const wrap = document.createElement('div');
      wrap.className = 'msg-bubble-wrap';

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';
      bubble.textContent = (msg.content || '').replace(/みかん食べながら|おやつ食べながら/g, '');

      if (msg.noteIdea) {
        const sticky = document.createElement('div');
        sticky.className = 'sticky-idea-card';

        const title = document.createElement('div');
        title.className = 'sticky-idea-title';
        title.textContent = '📌 整理メモの種';

        const body = document.createElement('div');
        body.textContent = msg.noteIdea;

        const adoptStickyBtn = document.createElement('button');
        adoptStickyBtn.type = 'button';
        adoptStickyBtn.className = 'btn-adopt-note';
        adoptStickyBtn.textContent = '📝 左のノートに採用';
        adoptStickyBtn.addEventListener('click', () => {
          appendToNotebook(msg.noteIdea);
        });

        sticky.appendChild(title);
        sticky.appendChild(body);
        sticky.appendChild(adoptStickyBtn);
        bubble.appendChild(sticky);
      }

      wrap.appendChild(bubble);

      const subActions = document.createElement('div');
      subActions.className = 'msg-sub-actions';
      const adoptMsgBtn = document.createElement('button');
      adoptMsgBtn.type = 'button';
      adoptMsgBtn.className = 'btn-adopt-subtle';
      adoptMsgBtn.textContent = '📝 ノートに採用';
      adoptMsgBtn.addEventListener('click', () => {
        appendToNotebook(msg.content);
      });
      subActions.appendChild(adoptMsgBtn);
      wrap.appendChild(subActions);

      if (
        isLastMessage &&
        msg.role === 'assistant' &&
        !isBusy &&
        Array.isArray(state.currentChoices) &&
        state.currentChoices.length > 0
      ) {
        const choicesRow = document.createElement('div');
        choicesRow.className = 'inline-choices-row';
        state.currentChoices.forEach((choiceText) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'choice-chip-btn';
          btn.textContent = choiceText;
          btn.addEventListener('click', () => {
            window.JikkaAudio?.playSFX('pop');
            handleUserSend(choiceText, null);
          });
          choicesRow.appendChild(btn);
        });
        wrap.appendChild(choicesRow);
      }

      row.appendChild(wrap);
      container.appendChild(row);
    });

    container.scrollTop = container.scrollHeight;
  }

  function showTypingIndicator() {
    const container = els['chat-timeline'];
    removeTypingIndicator();
    const row = document.createElement('div');
    row.className = 'msg-row assistant';
    row.id = 'active-typing-row';

    const img = document.createElement('img');
    img.className = 'msg-mini-avatar';
    img.src = getAvatarPath(state.profile);
    img.alt = state.profile.buddyName;

    const ind = document.createElement('div');
    ind.className = 'typing-indicator';
    ind.innerHTML = `<span>${getBuddyHonorific(state.profile)}が考え中</span><span class="typing-dots"><span></span><span></span><span></span></span>`;

    row.appendChild(img);
    row.appendChild(ind);
    container.appendChild(row);
    container.scrollTop = container.scrollHeight;
  }

  function removeTypingIndicator() {
    const existing = document.getElementById('active-typing-row');
    if (existing) existing.remove();
  }

  function appendToNotebook(textToAdd) {
    if (!textToAdd) return;
    const current = els['thesis-draft-textarea'].value;
    const separator = current && !current.endsWith('\n') ? '\n\n' : current ? '\n' : '';
    const updated = current + separator + textToAdd.trim() + '\n';

    state.draftText = updated;
    els['thesis-draft-textarea'].value = updated;
    els['thesis-draft-textarea'].scrollTop = els['thesis-draft-textarea'].scrollHeight;

    updateNotebookCounts();
    saveState(true);
    window.JikkaAudio?.playSFX('reward');
    triggerBuddyHop('cheering');
    showToast('📖 左の卒論ノートに追記しました！');
  }

  // =========================================================================
  // 会話送信 ＆ 3つのアクションボタン処理
  // =========================================================================
  function setBusyState(busy) {
    isBusy = busy;
    els['send-msg-btn'].disabled = busy;
    document.querySelectorAll('.stuck-action-btn').forEach((btn) => {
      btn.disabled = busy;
    });
  }

  function autoResizeChatInput() {
    const el = els['chat-input'];
    el.style.height = 'auto';
    el.style.height = Math.min(100, Math.max(38, el.scrollHeight)) + 'px';
  }

  async function handleUserSend(overrideText = null, actionType = null) {
    if (isBusy) return;

    const rawText = overrideText !== null ? overrideText : els['chat-input'].value.trim();
    if (!actionType && !rawText) return;

    // 万が一まだ運営者初期セット(.env)が終わっていない場合のみ1回セットアップを表示
    if (!serverReady) {
      pendingSendAfterInit = { overrideText: rawText, actionType };
      els['owner-init-dialog'].showModal();
      return;
    }

    if (overrideText === null && !actionType) {
      els['chat-input'].value = '';
      autoResizeChatInput();
    }

    const actionDisplayLabels = {
      stuck: '😣 いまここで詰まってる…！',
      clarify: '🤔 ここまでの話、つまりどういうことか整理してみて！',
      next: '💡 じゃあ次はどういう順番で書けばいいかな？'
    };

    const shownUserMessage = actionType ? actionDisplayLabels[actionType] : rawText;

    state.messages.push({
      id: 'u-' + Date.now(),
      role: 'user',
      content: shownUserMessage,
      isActionTrigger: Boolean(actionType)
    });
    state.currentChoices = [];
    saveState();

    setBusyState(true);
    renderMessages();
    showTypingIndicator();

    try {
      const aiReply = await window.JikkaAI.generateBuddyReply({
        profile: state.profile,
        thesisTopic: state.thesisTopic,
        draftText: state.draftText,
        history: state.messages.slice(0, -1),
        userText: rawText,
        actionType
      });

      removeTypingIndicator();

      if (typeof aiReply.remainingDaily === 'number') {
        remainingDaily = aiReply.remainingDaily;
        renderQuotaBadge();
      }

      state.messages.push({
        id: 'a-' + Date.now(),
        role: 'assistant',
        content: aiReply.reply,
        emotion: aiReply.emotion,
        noteIdea: aiReply.noteIdea || ''
      });
      state.currentChoices = aiReply.choices || [];
      saveState();

      setBusyState(false);
      renderMessages();
      triggerBuddyHop(aiReply.emotion || 'happy');
      window.JikkaAudio?.playSFX('reply');
    } catch (err) {
      removeTypingIndicator();
      setBusyState(false);

      if (err.code === 'SERVER_NOT_INITIALIZED') {
        serverReady = false;
        renderQuotaBadge();
        els['owner-init-dialog'].showModal();
        return;
      }

      showToast(`⚠️ ${err.message || '通信エラーが発生しました'}`);
      state.messages.push({
        id: 'err-' + Date.now(),
        role: 'assistant',
        content: err.message || `ごめんね${state.profile.userCall}、少し時間をおいてもう一回話しかけてみて！`,
        emotion: 'thinking',
        noteIdea: ''
      });
      renderMessages();
    }
  }

  // =========================================================================
  // 音声入力（完全トグル式：1回押してON ／ もう1回押してOFF）
  // =========================================================================
  function setupSpeechRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      els['mic-toggle-btn'].addEventListener('click', () => {
        showToast('⚠️ このブラウザは音声入力に対応していません（Chrome または Edge をお使いください）');
      });
      return;
    }

    recognition = new SpeechRec();
    recognition.lang = 'ja-JP';
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalChunk += transcript;
        } else {
          interimChunk += transcript;
        }
      }

      if (finalChunk) {
        const cur = els['chat-input'].value;
        const spacer = cur && !cur.endsWith(' ') && !cur.endsWith('\n') ? ' ' : '';
        els['chat-input'].value = cur + spacer + finalChunk.trim();
        autoResizeChatInput();
        els['chat-input'].scrollTop = els['chat-input'].scrollHeight;
      }

      if (interimChunk) {
        els['mic-interim-text'].textContent = `🗣️ 聞き取り中: 「${interimChunk}」`;
      } else {
        els['mic-interim-text'].textContent =
          '聞き取り中…そのまま話してください（もう1回マイクを押すとOFF）';
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setMicState(false);
        showToast('🎙️ マイクの使用を許可してください（アドレスバー左側から許可できます）');
      }
    };

    recognition.onend = () => {
      if (isMicActive) {
        try {
          recognition.start();
        } catch (_) {}
      }
    };

    els['mic-toggle-btn'].addEventListener('click', () => {
      window.JikkaAudio?.playSFX('pop');
      setMicState(!isMicActive);
    });
  }

  function setMicState(turnOn) {
    if (!recognition) return;
    isMicActive = turnOn;

    if (turnOn) {
      els['mic-toggle-btn'].setAttribute('aria-pressed', 'true');
      els['mic-btn-icon'].textContent = '🛑';
      els['mic-btn-label'].textContent = '押してOFF';
      els['mic-live-banner'].hidden = false;
      els['mic-interim-text'].textContent =
        '聞き取り中…そのまま話してください（もう1回マイクを押すとOFF）';
      try {
        recognition.start();
      } catch (_) {}
      showToast('🎙️ マイクON！声に出して話してみてください');
    } else {
      els['mic-toggle-btn'].setAttribute('aria-pressed', 'false');
      els['mic-btn-icon'].textContent = '🎙️';
      els['mic-btn-label'].textContent = 'マイク OFF';
      els['mic-live-banner'].hidden = true;
      try {
        recognition.stop();
      } catch (_) {}
      els['chat-input'].focus();
      showToast('🎙️ マイクをOFFにしました');
    }
  }

  // =========================================================================
  // 初回アンケート＆キャラ設定モーダル制御
  // =========================================================================
  let draftProfile = null;

  function openOnboardingModal() {
    draftProfile = { ...state.profile };
    syncOnboardingControls();
    els['onboarding-dialog'].showModal();
  }

  function syncOnboardingControls() {
    const p = draftProfile;

    const markSelected = (container, attr, val) => {
      container.querySelectorAll('.option-card-btn').forEach((btn) => {
        btn.classList.toggle('selected', btn.getAttribute(attr) === val);
      });
    };

    markSelected(els['user-gender-options'], 'data-user-gender', p.userGender);
    markSelected(els['buddy-gender-options'], 'data-buddy-gender', p.buddyGender);
    markSelected(els['age-group-options'], 'data-age', p.ageGroup);
    markSelected(els['personality-options'], 'data-personality', p.personality);

    els['buddy-name-input'].value = p.buddyName;
    els['user-call-input'].value = p.userCall;

    const nameBox = els['buddy-name-presets'];
    nameBox.innerHTML = '';
    (NAME_PRESETS[p.buddyGender] || NAME_PRESETS.girl).forEach((name) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'preset-chip';
      chip.textContent = name;
      chip.addEventListener('click', () => {
        draftProfile.buddyName = name;
        els['buddy-name-input'].value = name;
        updateOnboardingPreview();
      });
      nameBox.appendChild(chip);
    });

    const callBox = els['user-call-presets'];
    callBox.innerHTML = '';
    (CALL_PRESETS[p.userGender] || CALL_PRESETS.custom).forEach((callLabel) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'preset-chip';
      chip.textContent = callLabel;
      chip.addEventListener('click', () => {
        draftProfile.userCall = callLabel;
        els['user-call-input'].value = callLabel;
        updateOnboardingPreview();
      });
      callBox.appendChild(chip);
    });

    updateOnboardingPreview();
  }

  function updateOnboardingPreview() {
    const p = draftProfile;
    els['preview-buddy-img'].src = getAvatarPath(p);
    const rel = p.buddyGender === 'girl' ? '姪っ子' : '甥っ子';
    const ageText = p.ageGroup === 'older' ? '小学校高学年' : '小学校低学年';
    const honor = getBuddyHonorific(p);
    els['preview-buddy-title'].textContent = `${rel}・${honor}（${ageText}）`;

    els['preview-buddy-sample'].textContent =
      p.ageGroup === 'young'
        ? `「${p.userCall}、おかえりー！ 卒論で考えてること、なんでもきかせてー！」`
        : `「${p.userCall}、どこで詰まってるの？ 一緒に話して整理しようよ！」`;
  }

  function bindOnboardingEvents() {
    els['open-buddy-config-btn'].addEventListener('click', () => {
      window.JikkaAudio?.playSFX('pop');
      openOnboardingModal();
    });

    els['close-onboarding-x'].addEventListener('click', () => {
      els['onboarding-dialog'].close();
    });

    els['user-gender-options'].addEventListener('click', (e) => {
      const btn = e.target.closest('[data-user-gender]');
      if (!btn) return;
      const g = btn.getAttribute('data-user-gender');
      draftProfile.userGender = g;

      if (g === 'male') {
        draftProfile.buddyGender = 'girl';
        draftProfile.buddyName = NAME_PRESETS.girl[0];
        draftProfile.userCall = 'お兄ちゃん';
      } else if (g === 'female') {
        draftProfile.buddyGender = 'boy';
        draftProfile.buddyName = NAME_PRESETS.boy[0];
        draftProfile.userCall = 'お姉ちゃん';
      }
      syncOnboardingControls();
    });

    els['buddy-gender-options'].addEventListener('click', (e) => {
      const btn = e.target.closest('[data-buddy-gender]');
      if (!btn) return;
      const bg = btn.getAttribute('data-buddy-gender');
      draftProfile.buddyGender = bg;
      draftProfile.buddyName = NAME_PRESETS[bg][0];
      syncOnboardingControls();
    });

    els['age-group-options'].addEventListener('click', (e) => {
      const btn = e.target.closest('[data-age]');
      if (!btn) return;
      draftProfile.ageGroup = btn.getAttribute('data-age');
      syncOnboardingControls();
    });

    els['personality-options'].addEventListener('click', (e) => {
      const btn = e.target.closest('[data-personality]');
      if (!btn) return;
      draftProfile.personality = btn.getAttribute('data-personality');
      syncOnboardingControls();
    });

    els['buddy-name-input'].addEventListener('input', (e) => {
      draftProfile.buddyName = e.target.value.trim() || 'ひなた';
      updateOnboardingPreview();
    });

    els['user-call-input'].addEventListener('input', (e) => {
      draftProfile.userCall = e.target.value.trim() || 'お兄ちゃん';
      updateOnboardingPreview();
    });

    els['save-buddy-btn'].addEventListener('click', () => {
      const prevHonor = getBuddyHonorific(state.profile);
      state.profile = {
        ...draftProfile,
        buddyName: els['buddy-name-input'].value.trim() || draftProfile.buddyName || 'ひなた',
        userCall: els['user-call-input'].value.trim() || draftProfile.userCall || 'お兄ちゃん'
      };
      const isFirstTime = !state.hasCompletedOnboarding;
      state.hasCompletedOnboarding = true;

      if (isFirstTime || state.messages.length <= 1) {
        state.messages = [];
        ensureWelcomeMessage();
      } else if (prevHonor !== getBuddyHonorific(state.profile)) {
        state.messages.push({
          id: 'switch-' + Date.now(),
          role: 'assistant',
          content: `${state.profile.userCall}、ここからは${getBuddyHonorific(state.profile)}が聞くねー！ 続きを話そう！`,
          emotion: 'happy',
          noteIdea: ''
        });
      }

      saveState();
      renderAll();
      window.JikkaAudio?.playSFX('reward');
      els['onboarding-dialog'].close();
      showToast(`🏠 ${getBuddyHonorific(state.profile)}との相談部屋が準備できました！`);

      if (!serverReady) {
        els['owner-init-dialog'].showModal();
      }
    });
  }

  // =========================================================================
  // 運営者初回1回セット（.env登録）＆ ワークスペースイベント
  // =========================================================================
  function bindOwnerInitEvents() {
    els['ai-quota-pill'].addEventListener('click', () => {
      if (!serverReady) {
        els['owner-init-dialog'].showModal();
      }
    });

    els['save-owner-key-btn'].addEventListener('click', async () => {
      const key = els['owner-key-input'].value.trim();
      if (!key) {
        els['owner-init-msg'].style.color = 'var(--mic-red)';
        els['owner-init-msg'].textContent = '⚠️ APIキーを貼り付けてください';
        return;
      }

      els['save-owner-key-btn'].disabled = true;
      els['owner-init-msg'].style.color = 'var(--text-sub)';
      els['owner-init-msg'].textContent = 'Google AIと通信確認してサーバーに登録中…';

      try {
        const res = await window.JikkaAI.registerOwnerKey(key);
        serverReady = true;
        remainingDaily = res.remainingDaily ?? 80;
        renderQuotaBadge();
        els['owner-init-dialog'].close();
        window.JikkaAudio?.playSFX('reward');
        showToast('✅ サーバーへのAI初期セット完了！今後は開いた瞬間から賢いAIと話せます！');

        if (pendingSendAfterInit) {
          const req = pendingSendAfterInit;
          pendingSendAfterInit = null;
          if (!req.actionType && els['chat-input'].value.trim() === req.overrideText) {
            els['chat-input'].value = '';
            autoResizeChatInput();
          }
          handleUserSend(req.overrideText, req.actionType);
        }
      } catch (err) {
        els['owner-init-msg'].style.color = 'var(--mic-red)';
        els['owner-init-msg'].textContent = `❌ ${err.message}`;
      } finally {
        els['save-owner-key-btn'].disabled = false;
      }
    });
  }

  function bindWorkspaceEvents() {
    els['bgm-toggle-btn'].addEventListener('click', () => {
      const playing = window.JikkaAudio.toggleBGM();
      els['bgm-toggle-btn'].setAttribute('aria-pressed', playing ? 'true' : 'false');
      els['bgm-toggle-icon'].textContent = playing ? '🎵' : '🔇';
      els['bgm-toggle-text'].textContent = playing ? 'BGM ON' : 'BGM OFF';
      if (playing) {
        showToast('🎵 実家のBGM・環境音をONにしました');
      }
    });

    els['bgm-mode-select'].addEventListener('change', (e) => {
      window.JikkaAudio.setMode(e.target.value);
      if (!window.JikkaAudio.isPlaying) {
        els['bgm-toggle-btn'].click();
      }
    });

    els['bgm-volume-range'].addEventListener('input', (e) => {
      window.JikkaAudio.setVolume(e.target.value);
    });

    let saveTimer = null;
    const scheduleNotebookSave = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveState(true);
      }, 350);
    };

    els['thesis-topic-input'].addEventListener('input', (e) => {
      state.thesisTopic = e.target.value;
      scheduleNotebookSave();
    });

    els['thesis-draft-textarea'].addEventListener('input', (e) => {
      state.draftText = e.target.value;
      updateNotebookCounts();
      scheduleNotebookSave();
    });

    els['copy-draft-btn'].addEventListener('click', async () => {
      const text = state.draftText || '';
      if (!text.trim()) {
        showToast('📝 まだノートが空っぽです！');
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        window.JikkaAudio?.playSFX('pop');
        showToast('📋 卒論ノートの全文をコピーしました！');
      } catch (_) {
        els['thesis-draft-textarea'].select();
        document.execCommand('copy');
        showToast('📋 卒論ノートの全文をコピーしました！');
      }
    });

    els['download-txt-btn'].addEventListener('click', () => {
      const content =
        `【卒論テーマ・前提メモ】\n${state.thesisTopic || '（未記入）'}\n\n` +
        `【卒論ノート・下書き】\n${state.draftText || ''}\n`;
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `卒論ノート_${new Date().toISOString().slice(0, 10)}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      window.JikkaAudio?.playSFX('pop');
      showToast('📄 テキストファイルとして保存しました！');
    });

    els['clear-chat-btn'].addEventListener('click', () => {
      if (!confirm('左の「卒論ノート」と「テーマ」は残したまま、会話ログだけを新しくリセットしますか？')) {
        return;
      }
      state.messages = [];
      ensureWelcomeMessage();
      renderMessages();
      showToast('🔄 会話を新しくしました！');
    });

    document.querySelectorAll('.stuck-action-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const actionType = btn.getAttribute('data-action');
        window.JikkaAudio?.playSFX('pop');
        handleUserSend('', actionType);
      });
    });

    els['chat-input'].addEventListener('input', autoResizeChatInput);

    els['send-msg-btn'].addEventListener('click', () => {
      window.JikkaAudio?.playSFX('pop');
      handleUserSend(null, null);
    });

    els['chat-input'].addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        window.JikkaAudio?.playSFX('pop');
        handleUserSend(null, null);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    initDOMRefs();
    ensureWelcomeMessage();
    renderAll();

    bindOnboardingEvents();
    bindOwnerInitEvents();
    bindWorkspaceEvents();
    setupSpeechRecognition();

    const status = await window.JikkaAI.checkServerStatus();
    serverReady = Boolean(status.ready);
    remainingDaily = status.remainingDaily ?? 80;
    renderQuotaBadge();

    if (!state.hasCompletedOnboarding) {
      openOnboardingModal();
    } else if (!serverReady) {
      els['owner-init-dialog'].showModal();
    }
  });
})();
