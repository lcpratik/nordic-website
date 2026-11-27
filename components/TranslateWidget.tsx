"use client";

import { useEffect, useRef, useState } from "react";

const languages = [
  ["ar", "Arabic"], ["bn", "Bengali"], ["bg", "Bulgarian"], ["my", "Burmese"], ["zh-CN", "Chinese (Simplified)"],
  ["zh-TW", "Chinese (Traditional)"], ["hr", "Croatian"], ["cs", "Czech"], ["da", "Danish"], ["nl", "Dutch"],
  ["en", "English"], ["et", "Estonian"], ["fi", "Finnish"], ["fr", "French"], ["ka", "Georgian"], ["de", "German"],
  ["el", "Greek"], ["gu", "Gujarati"], ["he", "Hebrew"], ["hi", "Hindi"], ["hu", "Hungarian"], ["id", "Indonesian"],
  ["it", "Italian"], ["ja", "Japanese"], ["jv", "Javanese"], ["kn", "Kannada"], ["km", "Khmer"], ["ko", "Korean"],
  ["lo", "Lao"], ["lv", "Latvian"], ["lt", "Lithuanian"], ["ms", "Malay"], ["ml", "Malayalam"], ["mr", "Marathi"],
  ["ne", "Nepali"], ["no", "Norwegian"], ["fa", "Persian"], ["pl", "Polish"], ["pt", "Portuguese"], ["pa", "Punjabi"],
  ["ro", "Romanian"], ["ru", "Russian"], ["sr", "Serbian"], ["si", "Sinhala"], ["sk", "Slovak"], ["sl", "Slovenian"],
  ["es", "Spanish"], ["sw", "Swahili"], ["sv", "Swedish"], ["tl", "Tagalog"], ["ta", "Tamil"], ["te", "Telugu"],
  ["th", "Thai"], ["tr", "Turkish"], ["uk", "Ukrainian"], ["ur", "Urdu"], ["uz", "Uzbek"], ["vi", "Vietnamese"],
] as const;

type OriginalText = { node: Text; original: string };
const cachePrefix = "nordic-translation-v1:";

function decodeTranslation(value: string) {
  const decoder = document.createElement("textarea");
  decoder.innerHTML = value;
  return decoder.value;
}

export default function TranslateWidget() {
  const [language, setLanguage] = useState("en");
  const [availableLanguages, setAvailableLanguages] = useState<readonly (readonly [string, string])[]>(languages);
  const [message, setMessage] = useState("");
  const originals = useRef<OriginalText[]>([]);
  const originalByNode = useRef(new WeakMap<Text, string>());
  // The translated text this widget last wrote into each node, to tell its own writes from the page's.
  const written = useRef(new WeakMap<Text, string>());
  const selectedLanguage = useRef("en");
  const generation = useRef(0);

  useEffect(() => {
    fetch("/api/translate")
      .then((response) => response.ok ? response.json() : null)
      .then((data: { languages?: { language: string; name: string }[] } | null) => {
        if (!data?.languages?.length) return;
        const choices: (readonly [string, string])[] = [["en", "English"], ...data.languages
          .filter(({ language: code }) => code !== "en")
          .map(({ language: code, name }) => [code, name] as const)];
        setAvailableLanguages(choices);
        const saved = window.localStorage.getItem("nordic-language");
        if (saved && choices.some(([code]) => code === saved)) {
          selectedLanguage.current = saved;
          setLanguage(saved);
        }
      })
      .catch(() => undefined);
    const saved = window.localStorage.getItem("nordic-language");
    if (saved && languages.some(([code]) => code === saved)) {
      selectedLanguage.current = saved;
      setLanguage(saved);
    }
  }, []);

  useEffect(() => {
    selectedLanguage.current = language;
    document.documentElement.lang = language;
    const runId = ++generation.current;
    const restore = () => {
      originals.current = originals.current.filter(({ node, original }) => {
        if (!node.isConnected) return false;
        // The page may have changed this text since it was first seen; restore its latest English.
        node.data = originalByNode.current.get(node) ?? original;
        written.current.delete(node);
        return true;
      });
    };

    if (language === "en") {
      restore();
      setMessage("");
      return;
    }

    restore();
    setMessage("Translating…");

    const translateNodes = async (nodes: Text[]) => {
      const pending: { node: Text; original: string }[] = [];
      for (const node of nodes) {
        const original = originalByNode.current.get(node) ?? node.data;
        if (!originalByNode.current.has(node)) {
          originalByNode.current.set(node, original);
          originals.current.push({ node, original });
        }
        if (original.trim()) pending.push({ node, original });
      }

      for (let start = 0; start < pending.length; start += 80) {
        const batch = pending.slice(start, start + 80);
        const translated: (string | null)[] = await Promise.all(batch.map(async ({ original }) => {
          const cacheKey = `${cachePrefix}${language}:${original}`;
          const cached = window.localStorage.getItem(cacheKey);
          if (cached !== null) return cached;
          return null;
        }));
        const missingIndexes = translated.map((value, index) => value === null ? index : -1).filter((index) => index >= 0);
        if (missingIndexes.length) {
          try {
            const response = await fetch("/api/translate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ target: language, texts: missingIndexes.map((index) => batch[index].original) }),
            });
            if (!response.ok) throw new Error(response.status === 503 ? "Translation is not configured yet." : "Could not translate this page.");
            const data = await response.json() as { translations: string[] };
            missingIndexes.forEach((batchIndex, resultIndex) => {
              const value = data.translations[resultIndex];
              if (typeof value === "string") {
                const decoded = decodeTranslation(value);
                translated[batchIndex] = decoded;
                try { window.localStorage.setItem(`${cachePrefix}${language}:${batch[batchIndex].original}`, decoded); } catch { /* Cache is optional. */ }
              }
            });
          } catch (error) {
            if (runId === generation.current) setMessage(error instanceof Error ? error.message : "Translation failed.");
            return;
          }
        }
        if (runId !== generation.current) return;
        batch.forEach(({ node }, index) => {
          if (node.isConnected && typeof translated[index] === "string") {
            node.data = translated[index]!;
            written.current.set(node, node.data);
          }
        });
      }
      if (runId === generation.current) setMessage("");
    };

    const collect = () => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent || parent.closest("script,style,noscript,textarea,input,select,option,[translate=\"no\"],[data-translate-ignore]")) return NodeFilter.FILTER_REJECT;
          return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        },
      });
      const nodes: Text[] = [];
      let node: Node | null;
      while ((node = walker.nextNode())) nodes.push(node as Text);
      void translateNodes(nodes);
    };

    collect();
    const observer = new MutationObserver((records) => {
      const added = records.flatMap((record) => Array.from(record.addedNodes));
      const nodes: Text[] = [];
      // Text the page rewrote in place (for example React state updates): take it as the new English.
      for (const record of records) {
        if (record.type !== "characterData" || !(record.target instanceof Text)) continue;
        const text = record.target;
        if (!originalByNode.current.has(text) || written.current.get(text) === text.data) continue;
        if (!text.data.trim() || nodes.includes(text)) continue;
        originalByNode.current.set(text, text.data);
        written.current.delete(text);
        nodes.push(text);
      }
      const accept = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = node as Text;
          if (text.data.trim() && !originalByNode.current.has(text)) nodes.push(text);
        } else if (node instanceof Element && !node.matches("script,style,noscript,textarea,input,select,option,[translate=\"no\"],[data-translate-ignore]")) {
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          let text: Node | null;
          while ((text = walker.nextNode())) {
            const textNode = text as Text;
            if (textNode.data.trim() && !originalByNode.current.has(textNode)) nodes.push(textNode);
          }
        }
      };
      added.forEach(accept);
      if (nodes.length && selectedLanguage.current !== "en") void translateNodes(nodes);
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      if (generation.current === runId) generation.current++;
    };
  }, [language]);

  return (
    <div data-translate-ignore className="language-picker">
      <label className="sr-only" htmlFor="site-language">Read this site in</label>
      <span className="language-select">
      <select
        id="site-language"
        aria-label="Read this site in another language"
        value={language}
        onChange={(event) => {
          const next = event.target.value;
          window.localStorage.setItem("nordic-language", next);
          setLanguage(next);
        }}
      >
        {availableLanguages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      </span>
      {message && <span className="language-status" role="status">{message}</span>}
    </div>
  );
}
