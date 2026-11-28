/**
 * 実家の卒論おたすけ部屋 - 高速レスポンスAIエンジン（v5: 2〜4秒の快適テンポ重視版）
 *
 * - 起動時にAPIキーで利用可能な最速の Flash-Lite モデルを自動検出してキャッシュ（無駄な404リトライゼロ）
 * - 出力JSONから余計な隠し長文を省き、テンポよくポンポン返しつつ文脈も外さないバランス設計
 */
(function () {
  const DAILY_LIMIT_LOCAL = 80;
  const QUOTA_STORAGE_KEY = 'jikka_daily_quota_v1';

  let cachedFastCandidates = null;

  const AGE_TRAITS = {
    young: {
      label: '小学校低学年（7〜8歳くらい）',
      prompt:
        '小学校低学年（7〜8歳）くらいの素直な子どもとして、むずかしい言葉を使わずやわらかい話し言葉で返してください。相手が言った具体的な内容に反応して、「えっ、それって〇〇ってこと？」「なんでそう思ったの？」と素朴で答えやすい質問を1つ投げます。'
    },
    older: {
      label: '小学校高学年（10〜12歳くらい）',
      prompt:
        '小学校高学年（10〜12歳）くらいの好奇心旺盛な子どもとして、親しみやすい相棒のような距離感で返してください。相手の話の中身を掴んで、「なるほど！でもさ、〇〇と△△だとどっちが大きいの？」「つまり一番言いたいのは〜ってこと？」とテンポよく聞き返します。'
    }
  };

  const PERSONALITY_TRAITS = {
    genki: {
      label: '元気いっぱい・ノリがいい',
      prompt: '明るくてノリがよく、「そこめっちゃ面白いじゃん！」と楽しく乗せてくれます。'
    },
    nonbiri: {
      label: 'のんびり・マイペース',
      prompt: 'おっとり穏やかで、焦らせずに話を聞いてくれます。'
    },
    curious: {
      label: '知りたがり・質問好き',
      prompt: '好奇心旺盛で、「えっ、なんで？」と興味津々で聞いてくれます。'
    }
  };

  function buildSystemPrompt(profile, thesisTopic, draftText) {
    const relationLabel = profile.buddyGender === 'girl' ? '姪っ子（女の子）' : '甥っ子（男の子）';
    const firstPerson = profile.buddyGender === 'girl' ? 'わたし' : 'ぼく';
    const ageInfo = AGE_TRAITS[profile.ageGroup] || AGE_TRAITS.young;
    const persInfo = PERSONALITY_TRAITS[profile.personality] || PERSONALITY_TRAITS.genki;

    const trimmedDraft = (draftText || '').trim();
    const draftContext =
      trimmedDraft.length > 1800
        ? '…（前半省略）…\n' + trimmedDraft.slice(-1800)
        : trimmedDraft || '（まだ白紙）';

    return `あなたはユーザーの${relationLabel}「${profile.buddyName}」です。ユーザーを「${profile.userCall}」と呼び、一人称は「${firstPerson}」です。
実家の和室で${profile.userCall}の卒論の壁打ち相手をしています。

【キャラ設定】
- ${ageInfo.prompt}
- ${persInfo.prompt}

【ルール】
1. 否定せずまず面白がり、${profile.userCall}が話した具体的な中身に触れて返す（汎用的なオウム返し禁止）。
2. 専門用語・説教・論文調（「〜である」調）の代筆はしない。目的は${profile.userCall}の頭を整理させること。
3. セリフ（reply）は短くテンポよく2〜3文（60〜130文字程度）にする。
4. 今回の話の中身に即した答えやすい2択（各24文字以内）を \`choices\` に2つ入れる。

【卒論情報】
■ テーマ：${(thesisTopic || '').trim() || '（会話から汲み取る）'}
■ ノート末尾：
${draftContext}

【出力（JSONのみ）】
{
  "reply": "${profile.buddyName}のセリフ（2〜3文）",
  "emotion": "happy | curious | amazed | thinking | cheering",
  "choices": ["具体的な選択肢A", "具体的な選択肢B"],
  "noteIdea": "整理メモや次に書く順番メモが必要な時だけ1〜2行で書く（通常ターンは空文字 \"\"）"
}`;
  }

  function buildActionUserInstruction(actionType, draftText, thesisTopic, profile) {
    const hasDraft = (draftText || '').trim().length > 0;
    const lastLines = hasDraft ? draftText.trim().slice(-400) : '';

    if (actionType === 'stuck') {
      return hasDraft
        ? `【ボタン：いまここで詰まってる】ノート末尾「${lastLines}」で手が止まっています。ここまで書けたことを褒めつつ、直後に書く内容の具体的な2つの方向性を子ども言葉で提案し、choicesにもその2択を入れてください。`
        : `【ボタン：いまここで詰まってる】まだ書き出せずに止まっています。テーマ「${thesisTopic || '未記入'}」を踏まえ、最初の一歩として話しやすそうな具体的な2択を投げかけてください。`;
    }
    if (actionType === 'clarify') {
      return `【ボタン：それ、どういうこと？】ここまでの会話とノートから、${profile.userCall}が一番言いたい核心を子ども言葉で一言にまとめて「つまり『〇〇』ってことで合ってる？」と確認してください。noteIdeaに整理メモを入れ、choicesは確認用2択にしてください。`;
    }
    if (actionType === 'next') {
      return `【ボタン：じゃあ次どう書けばいい？】ここまでの話から、次に書くべき具体的な話題の順番（①…→②…）を子どもらしく提案してください。noteIdeaに「【次に書く流れ】①… → ②…」を入れ、choicesに次の2択を入れてください。`;
    }
    return '';
  }

  function extractCandidateJson(geminiResponseJsonStrOrObj) {
    const data =
      typeof geminiResponseJsonStrOrObj === 'string'
        ? JSON.parse(geminiResponseJsonStrOrObj)
        : geminiResponseJsonStrOrObj;
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const textPart =
      parts.filter((p) => !p.thought && typeof p.text === 'string').pop() || parts[parts.length - 1];
    return safeParseAIJson(textPart?.text || '');
  }

  function safeParseAIJson(rawText) {
    if (!rawText) return null;
    let cleaned = rawText.trim();
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return normalizeResponse(JSON.parse(cleaned));
    } catch (_) {
      const firstBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        try {
          return normalizeResponse(JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)));
        } catch (__) {}
      }
      return {
        reply: cleaned.slice(0, 350),
        emotion: 'happy',
        choices: [],
        noteIdea: ''
      };
    }
  }

  function normalizeResponse(obj) {
    const validEmotions = ['happy', 'curious', 'amazed', 'thinking', 'cheering'];
    return {
      reply: typeof obj.reply === 'string' && obj.reply.trim() ? obj.reply.trim() : 'うんうん！もう少し教えて！',
      emotion: validEmotions.includes(obj.emotion) ? obj.emotion : 'happy',
      choices: Array.isArray(obj.choices)
        ? obj.choices.filter((c) => typeof c === 'string' && c.trim()).slice(0, 2)
        : [],
      noteIdea: typeof obj.noteIdea === 'string' ? obj.noteIdea.trim() : ''
    };
  }

  function getLocalQuota() {
    const today = new Date().toISOString().slice(0, 10);
    try {
      const saved = JSON.parse(localStorage.getItem(QUOTA_STORAGE_KEY) || '{}');
      if (saved.day === today) return saved;
    } catch (_) {}
    return { day: today, used: 0 };
  }

  function incrementLocalQuota() {
    const q = getLocalQuota();
    q.used += 1;
    try {
      localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(q));
    } catch (_) {}
    return Math.max(0, DAILY_LIMIT_LOCAL - q.used);
  }

  function getDirectFallbackKey() {
    const fromEnvFile = (window.__JIKKA_SERVER_ENV__?.apiKey || '').trim();
    if (fromEnvFile) return fromEnvFile;
    try {
      const ownerSaved = localStorage.getItem('jikka_owner_key_v1') || '';
      if (ownerSaved.trim()) return ownerSaved.trim();
      const legacy = JSON.parse(localStorage.getItem('jikka_sotsuron_ai_v1') || '{}');
      if (legacy.apiKey && legacy.apiKey.trim().startsWith('AIza')) return legacy.apiKey.trim();
    } catch (_) {}
    return '';
  }

  // APIキーで実際に使える最速モデル（Flash-Lite最優先 → Flash low思考）を自動検出してキャッシュ
  async function resolveFastModelCandidates(apiKey) {
    if (cachedFastCandidates && cachedFastCandidates.length > 0) {
      return cachedFastCandidates;
    }
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
      );
      if (res.ok) {
        const data = await res.json();
        const validIds = (data.models || [])
          .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
          .map((m) => String(m.name || '').replace(/^models\//, ''))
          .filter(
            (id) =>
              id.startsWith('gemini-') &&
              !id.includes('tts') &&
              !id.includes('image') &&
              !id.includes('embedding') &&
              !id.includes('live') &&
              !id.includes('computer-use') &&
              !id.includes('robotics') &&
              !id.startsWith('gemini-1.') &&
              !id.startsWith('gemini-2.0') &&
              !id.startsWith('gemini-2.5')
          );

        const flashLites = validIds
          .filter((id) => id.includes('flash-lite'))
          .sort()
          .reverse();
        const flashes = validIds
          .filter((id) => id.includes('flash') && !id.includes('lite'))
          .sort()
          .reverse();

        const ordered = [];
        flashLites.forEach((id) => ordered.push({ model: id, thinkingLevel: '' }));
        flashes.forEach((id) => ordered.push({ model: id, thinkingLevel: 'low' }));

        if (ordered.length > 0) {
          cachedFastCandidates = ordered.slice(0, 4);
          return cachedFastCandidates;
        }
      }
    } catch (_) {}

    cachedFastCandidates = [
      { model: 'gemini-3.5-flash-lite', thinkingLevel: '' },
      { model: 'gemini-3.1-flash-lite', thinkingLevel: '' },
      { model: 'gemini-3.8-flash', thinkingLevel: 'low' }
    ];
    return cachedFastCandidates;
  }

  async function checkServerStatus() {
    // バックグラウンドで最速モデル一覧をプリロードしておく（初回送信の待ち時間ゼロ化）
    const existingKey = getDirectFallbackKey();
    if (existingKey) {
      resolveFastModelCandidates(existingKey);
    }

    if (location.protocol.startsWith('http')) {
      try {
        const res = await fetch('/api/status', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (!data.ready && existingKey) {
            const migrated = await registerOwnerKey(existingKey);
            if (migrated.ok) {
              return {
                ready: true,
                remainingDaily: migrated.remainingDaily,
                dailyLimit: migrated.dailyLimit
              };
            }
          }
          return data;
        }
      } catch (_) {}
    }

    const q = getLocalQuota();
    return {
      ready: Boolean(existingKey),
      dailyLimit: DAILY_LIMIT_LOCAL,
      remainingDaily: Math.max(0, DAILY_LIMIT_LOCAL - q.used)
    };
  }

  async function registerOwnerKey(rawKey) {
    const clean = (rawKey || '').trim();
    if (!clean) throw new Error('APIキーを入力してください');

    if (location.protocol.startsWith('http')) {
      try {
        const res = await fetch('/api/owner-init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: clean })
        });
        if (res.status !== 404) {
          const data = await res.json();
          if (!res.ok || !data.ok) {
            throw new Error(data.error || 'キーの登録に失敗しました');
          }
          try {
            localStorage.setItem('jikka_owner_key_v1', clean);
          } catch (_) {}
          resolveFastModelCandidates(clean);
          return data;
        }
      } catch (err) {
        if (err.message && !err.message.includes('Unexpected token') && !err.message.includes('Failed to fetch')) {
          throw err;
        }
      }
    }

    const candidates = await resolveFastModelCandidates(clean);
    const testModel = candidates[0]?.model || 'gemini-3.8-flash';
    const checkUrl = `https://generativelanguage.googleapis.com/v1beta/models/${testModel}:generateContent?key=${encodeURIComponent(
      clean
    )}`;
    const checkRes = await fetch(checkUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'テスト' }] }] })
    });
    if (!checkRes.ok) {
      throw new Error('APIキーが正しくありません。Google AI Studioのキーを確認してください');
    }
    localStorage.setItem('jikka_owner_key_v1', clean);
    const q = getLocalQuota();
    return {
      ok: true,
      dailyLimit: DAILY_LIMIT_LOCAL,
      remainingDaily: Math.max(0, DAILY_LIMIT_LOCAL - q.used)
    };
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function callDirectFastGemini(apiKey, systemPrompt, messages) {
    const q = getLocalQuota();
    if (q.used >= DAILY_LIMIT_LOCAL) {
      throw new Error(`本日の会話上限（${DAILY_LIMIT_LOCAL}回）に達しました！また明日話そうね！`);
    }

    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    }));

    const candidates = await resolveFastModelCandidates(apiKey);
    let lastStatus = 0;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      if (i > 0) await sleep(350);

      const generationConfig = {
        temperature: 0.75,
        maxOutputTokens: 512,
        responseMimeType: 'application/json'
      };
      if (cand.thinkingLevel) {
        generationConfig.thinkingConfig = { thinkingLevel: cand.thinkingLevel };
      }

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${cand.model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig
          }),
          signal: controller.signal
        });
        clearTimeout(timer);

        if (res.ok) {
          const data = await res.json();
          const parsed = extractCandidateJson(data);
          // 成功した最速モデルを先頭に固定して次回以降0ロスにする
          if (i > 0) {
            cachedFastCandidates = [cand, ...candidates.filter((_, idx) => idx !== i)];
          }
          const remaining = incrementLocalQuota();
          return { ...parsed, remainingDaily: remaining, usedModel: cand.model };
        }
        lastStatus = res.status;
        if (res.status === 403) break;
      } catch (_) {}
    }

    throw new Error(
      lastStatus === 503
        ? 'AIサーバーが一瞬混み合いました🙏 もう1回だけ押してみてください！'
        : `AI通信エラー (HTTP ${lastStatus || 'タイムアウト'})`
    );
  }

  async function generateBuddyReply({ profile, thesisTopic, draftText, history, userText, actionType }) {
    const systemPrompt = buildSystemPrompt(profile, thesisTopic, draftText);

    // 直近8ターンに絞って入力トークンも軽量・高速化
    const recentMessages = (history || [])
      .slice(-8)
      .map((m) => ({
        role: m.role,
        content: String(m.content || '').slice(0, 800)
      }));

    if (actionType) {
      recentMessages.push({
        role: 'user',
        content: buildActionUserInstruction(actionType, draftText, thesisTopic, profile)
      });
    } else if (userText) {
      recentMessages.push({
        role: 'user',
        content: String(userText).slice(0, 800)
      });
    }

    // 1) 高速エンドポイント（/api/chat-fast）があればサーバー経由（旧サーバーなら即404でスキップ！）
    if (location.protocol.startsWith('http')) {
      try {
        const res = await fetch('/api/chat-fast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ systemPrompt, messages: recentMessages })
        });
        if (res.status !== 404) {
          const data = await res.json();
          if (res.ok && data.ok) {
            const parsed = extractCandidateJson(data.rawGeminiJson);
            return {
              ...parsed,
              remainingDaily: data.remainingDaily,
              usedModel: data.usedModel
            };
          }
          if (data.code === 'DAILY_LIMIT' || data.code === 'RPM_LIMIT') {
            throw new Error(data.error);
          }
        }
      } catch (e) {
        if (e.message && e.message.includes('上限')) throw e;
      }
    }

    // 2) ブラウザ高速ルート（サーバー再起動なし・F5だけでも即座に2〜4秒で返る！）
    const directKey = getDirectFallbackKey();
    if (!directKey) {
      const err = new Error('サーバー初期設定が未完了です');
      err.code = 'SERVER_NOT_INITIALIZED';
      throw err;
    }
    return await callDirectFastGemini(directKey, systemPrompt, recentMessages);
  }

  window.JikkaAI = {
    AGE_TRAITS,
    PERSONALITY_TRAITS,
    checkServerStatus,
    registerOwnerKey,
    generateBuddyReply
  };
})();
