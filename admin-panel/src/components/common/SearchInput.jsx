"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Search box that reports what was typed after a short pause (debounced), so
 * the server is not queried on every key press. Enter searches immediately.
 *
 * @param {object} props
 * @param {string} props.value the search currently applied (e.g. from the URL)
 * @param {(text: string) => void} props.onSearch called with the trimmed text
 * @param {string} props.label accessible label
 * @param {string} [props.placeholder]
 * @param {number} [props.delay] debounce delay in ms
 * @param {number} [props.maxLength]
 * @param {string} [props.className]
 */
export function SearchInput({ value = "", onSearch, label, placeholder, delay = 350, maxLength, className }) {
  const [text, setText] = useState(value);
  const [applied, setApplied] = useState(value);
  const onSearchRef = useRef(onSearch);

  useEffect(() => {
    onSearchRef.current = onSearch;
  });

  // The applied search changed from outside (e.g. "Clear filters"): show it.
  // Typed text that only differs by surrounding spaces is kept as typed.
  if (value !== applied) {
    setApplied(value);
    if (text.trim() !== value) setText(value);
  }

  useEffect(() => {
    if (text.trim() === value) return undefined;
    const timer = setTimeout(() => onSearchRef.current(text.trim()), delay);
    return () => clearTimeout(timer);
  }, [text, value, delay]);

  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        type="search"
        role="searchbox"
        aria-label={label}
        placeholder={placeholder}
        maxLength={maxLength}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onSearchRef.current(text.trim());
          }
        }}
        className="h-9 pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
      />
      {text && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setText("");
            onSearchRef.current("");
          }}
          className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
