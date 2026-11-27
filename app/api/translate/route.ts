import { NextResponse } from "next/server";

const languageCode = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;

export async function GET() {
  const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Translation is not configured yet." }, { status: 503 });
  const url = new URL("https://translation.googleapis.com/language/translate/v2/languages");
  url.searchParams.set("key", apiKey);
  url.searchParams.set("target", "en");
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return NextResponse.json({ error: "Could not load languages." }, { status: 502 });
    const data = await response.json() as { data?: { languages?: { language: string; name: string }[] } };
    const languages = data.data?.languages?.filter(({ language }) => languageCode.test(language)) ?? [];
    return NextResponse.json({ languages });
  } catch {
    return NextResponse.json({ error: "Could not load languages." }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "Translation is not configured yet." }, { status: 503 });
  }

  let body: { target?: unknown; texts?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const { target, texts } = body;
  if (typeof target !== "string" || !languageCode.test(target) || target === "en" ||
      !Array.isArray(texts) || texts.length < 1 || texts.length > 80 ||
      !texts.every((text) => typeof text === "string" && text.length <= 5000)) {
    return NextResponse.json({ error: "Invalid translation request." }, { status: 400 });
  }

  const totalCharacters = (texts as string[]).reduce((sum, text) => sum + text.length, 0);
  if (totalCharacters > 30000) {
    return NextResponse.json({ error: "Translation request is too large." }, { status: 413 });
  }

  try {
    const url = new URL("https://translation.googleapis.com/language/translate/v2");
    url.searchParams.set("key", apiKey);
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q: texts, target, format: "text", source: "en" }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      console.error("Translation provider returned an error", response.status);
      return NextResponse.json({ error: "Could not translate this page." }, { status: 502 });
    }
    const data = await response.json() as { data?: { translations?: { translatedText?: string }[] } };
    const translations = data.data?.translations?.map((item) => item.translatedText);
    if (!translations || translations.length !== texts.length || translations.some((item) => typeof item !== "string")) {
      return NextResponse.json({ error: "Translation provider returned an invalid response." }, { status: 502 });
    }
    return NextResponse.json({ translations });
  } catch {
    return NextResponse.json({ error: "Could not reach the translation service." }, { status: 502 });
  }
}
