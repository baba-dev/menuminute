"use client";

import { useEffect, useId, useState } from "react";

export function AtlasSearchInput({ id, defaultValue }: { id: string; defaultValue: string }) {
  const [value, setValue] = useState(defaultValue);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const list = useId();
  useEffect(() => {
    const query = value.trim();
    if (query.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/atlas/suggest?q=" + encodeURIComponent(query), {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) return;
        const data = (await response.json()) as { suggestions?: { title: string }[] };
        if (!controller.signal.aborted)
          setSuggestions(
            [...new Set((data.suggestions ?? []).map((entry) => entry.title))].slice(0, 6)
          );
      } catch {
        /* Search form remains fully functional without suggestions. */
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value]);
  return (
    <>
      <input
        id={id}
        name="q"
        type="search"
        maxLength={100}
        list={list}
        autoComplete="off"
        placeholder="Search dishes, ingredients, cuisines..."
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setSuggestions([]);
        }}
      />
      <datalist id={list}>
        {suggestions.map((title) => (
          <option key={title} value={title} />
        ))}
      </datalist>
    </>
  );
}
