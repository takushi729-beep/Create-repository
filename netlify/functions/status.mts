export default async () => {
  const apiKey = (Netlify.env.get("GEMINI_API_KEY") ?? "").trim();
  const dailyLimit = Number(Netlify.env.get("DAILY_LIMIT") ?? "80") || 80;

  return Response.json(
    {
      ready: Boolean(apiKey),
      dailyLimit,
      remainingDaily: dailyLimit,
    },
    {
      headers: {
        "cache-control": "no-store",
      },
    }
  );
};

export const config = {
  path: "/api/status",
  method: ["GET"],
};
