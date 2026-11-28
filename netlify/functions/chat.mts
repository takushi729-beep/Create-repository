type ChatMessage = {
  role?: string;
  content?: string;
};

type ModelCandidate = {
  model: string;
  thinkingLevel: string;
};

let cachedFastModels: ModelCandidate[] | null = null;

async function resolveFastModels(apiKey: string): Promise<ModelCandidate[]> {
  if (cachedFastModels && cachedFastModels.length > 0) {
    return cachedFastModels;
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const validIds = (data.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
        .map((m) => String(m.name ?? "").replace(/^models\//, ""))
        .filter(
          (id) =>
            id.startsWith("gemini-") &&
            !id.includes("tts") &&
            !id.includes("image") &&
            !id.includes("embedding") &&
            !id.includes("live") &&
            !id.includes("computer-use") &&
            !id.includes("robotics") &&
            !id.startsWith("gemini-1.") &&
            !id.startsWith("gemini-2.0") &&
            !id.startsWith("gemini-2.5")
        );

      const flashLites = validIds
        .filter((id) => id.includes("flash-lite"))
        .sort()
        .reverse();
      const flashes = validIds
        .filter((id) => id.includes("flash") && !id.includes("lite"))
        .sort()
        .reverse();

      const ordered: ModelCandidate[] = [];
      for (const id of flashLites) ordered.push({ model: id, thinkingLevel: "" });
      for (const id of flashes) ordered.push({ model: id, thinkingLevel: "low" });

      if (ordered.length > 0) {
        cachedFastModels = ordered.slice(0, 4);
        return cachedFastModels;
      }
    }
  } catch {
    // Fall back to default model list
  }

  cachedFastModels = [
    { model: "gemini-3.5-flash-lite", thinkingLevel: "" },
    { model: "gemini-3.1-flash-lite", thinkingLevel: "" },
    { model: "gemini-3.8-flash", thinkingLevel: "low" },
  ];
  return cachedFastModels;
}

export default async (req: Request) => {
  const apiKey = (Netlify.env.get("GEMINI_API_KEY") ?? "").trim();
  if (!apiKey) {
    return Response.json(
      {
        ok: false,
        code: "SERVER_NOT_INITIALIZED",
        error: "Netlifyの環境変数 GEMINI_API_KEY が未設定です",
      },
      { status: 500 }
    );
  }

  let body: { systemPrompt?: string; messages?: ChatMessage[] };
  try {
    body = (await req.json()) as { systemPrompt?: string; messages?: ChatMessage[] };
  } catch {
    return Response.json({ ok: false, error: "リクエスト形式が正しくありません" }, { status: 400 });
  }

  const systemPrompt = String(body.systemPrompt ?? "").slice(0, 4500);
  const rawMessages = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
  if (rawMessages.length === 0) {
    return Response.json({ ok: false, error: "メッセージが空です" }, { status: 400 });
  }

  const contents = rawMessages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content ?? "").slice(0, 1000) }],
  }));

  const candidates = await resolveFastModels(apiKey);
  let lastStatus = 500;
  let lastError = "AI通信に失敗しました";

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    if (i > 0) {
      await new Promise((r) => setTimeout(r, 350));
    }

    const generationConfig: Record<string, unknown> = {
      temperature: 0.75,
      maxOutputTokens: 512,
      responseMimeType: "application/json",
    };
    if (cand.thinkingLevel) {
      generationConfig.thinkingConfig = { thinkingLevel: cand.thinkingLevel };
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      cand.model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig,
        }),
      });

      if (res.ok) {
        const rawGeminiJson = await res.text();
        if (i > 0) {
          cachedFastModels = [cand, ...candidates.filter((_, idx) => idx !== i)];
        }
        return Response.json(
          {
            ok: true,
            usedModel: cand.model,
            rawGeminiJson,
          },
          {
            headers: { "cache-control": "no-store" },
          }
        );
      }

      lastStatus = res.status;
      lastError = `HTTP ${res.status}`;
      if (res.status === 403) break;
    } catch {
      lastError = "ネットワークエラー";
    }
  }

  return Response.json(
    {
      ok: false,
      error:
        lastStatus === 503
          ? "いまAIサーバーが一瞬混み合っています🙏 少し待ってもう一度押してみてください！"
          : `AI通信エラー (${lastError})`,
    },
    { status: lastStatus === 503 ? 503 : 500 }
  );
};

export const config = {
  path: ["/api/chat-fast", "/api/chat"],
  method: ["POST"],
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["ip", "domain"],
    windowSize: 60,
    windowLimit: 12,
  },
};
