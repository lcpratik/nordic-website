"use client";

import { useEffect, useMemo, useRef, useState } from "react";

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

// Shown first in the menu: the languages most visitors to Thamel read.
const favouriteCodes = ["en", "ne", "hi", "zh-CN", "ja", "ko", "fr", "de", "es"];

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
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const pickerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Menu: focus the search on open, close on outside click or Escape, keep the highlighted language in view.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    searchRef.current?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); buttonRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    listRef.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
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
      const skip = "script,style,noscript,textarea,input,select,option,[translate=\"no\"],[data-translate-ignore]";
      const accept = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const text = node as Text;
          if (text.parentElement?.closest(skip)) return;
          if (text.data.trim() && !originalByNode.current.has(text)) nodes.push(text);
        } else if (node instanceof Element && !node.closest(skip)) {
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          let text: Node | null;
          while ((text = walker.nextNode())) {
            const textNode = text as Text;
            if (textNode.parentElement?.closest(skip)) continue;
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

  const choose = (code: string) => {
    window.localStorage.setItem("nordic-language", code);
    setLanguage(code);
    setOpen(false);
    buttonRef.current?.focus();
  };

  // Each language in its own words (日本語, नेपाली, Français), from the browser's own list of names.
  const native = useMemo(() => {
    const names = new Map<string, string>();
    for (const [code, name] of availableLanguages) {
      let own = name;
      try {
        own = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? name;
      } catch { /* Unknown to this browser: keep the English name. */ }
      names.set(code, own.charAt(0).toLocaleUpperCase(code) + own.slice(1));
    }
    return names;
  }, [availableLanguages]);
  const ownName = (code: string, name: string) => native.get(code) ?? name;

  const currentName = availableLanguages.find(([code]) => code === language)?.[1] ?? "English";
  const search = query.trim().toLowerCase();
  const all = search
    ? availableLanguages.filter(([code, name]) =>
        name.toLowerCase().includes(search) || ownName(code, name).toLowerCase().includes(search) || code.toLowerCase() === search)
    : availableLanguages;
  const favourites = search ? [] : favouriteCodes
    .map((code) => availableLanguages.find(([c]) => c === code))
    .filter((entry): entry is readonly [string, string] => !!entry);
  const shown = [...favourites, ...all];

  const option = ([code, name]: readonly [string, string], index: number) => (
    <li
      key={`${index < favourites.length ? "fav" : "all"}-${code}`}
      role="option"
      aria-selected={code === language}
      className={`language-option${index === active ? " is-active" : ""}`}
      onMouseEnter={() => setActive(index)}
      onClick={() => choose(code)}
    >
      <span className="language-own" lang={code}>{ownName(code, name)}</span>
      {ownName(code, name) !== name && <span className="language-english">{name}</span>}
    </li>
  );

  return (
    <div data-translate-ignore className="language-picker" ref={pickerRef}>
      <button
        ref={buttonRef}
        type="button"
        className="language-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Language: ${currentName}. Change language`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="language-current" lang={language}>{ownName(language, currentName)}</span>
      </button>
      {open && (
        <div className="language-menu" data-lenis-prevent>
          <input
            ref={searchRef}
            className="language-search"
            type="text"
            placeholder="Find a language"
            aria-label="Find a language"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); setActive((i) => Math.min(i + 1, shown.length - 1)); }
              else if (event.key === "ArrowUp") { event.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
              else if (event.key === "Enter" && shown[active]) { event.preventDefault(); choose(shown[active][0]); }
            }}
          />
          <div className="language-scroll" ref={listRef}>
            {favourites.length > 0 && (
              <>
                <p className="language-group">Often chosen</p>
                <ul className="language-list" role="listbox" aria-label="Often chosen languages">
                  {favourites.map((entry, i) => option(entry, i))}
                </ul>
                <p className="language-group">All languages</p>
              </>
            )}
            <ul className="language-list" role="listbox" aria-label="All languages">
              {all.map((entry, i) => option(entry, favourites.length + i))}
              {!all.length && <li className="language-empty">No language by that name</li>}
            </ul>
          </div>
        </div>
      )}
      {message && <span className="language-status" role="status">{message}</span>}
    </div>
  );
}
