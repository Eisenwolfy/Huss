export function Globe({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" className={`shrink-0 ${className}`}>
      <ellipse cx="60" cy="112" rx="26" ry="5" fill="#000" opacity="0.08" />
      <circle cx="60" cy="60" r="46" fill="#1cb0f6" />
      <path
        d="M27 40c9-11 24-13 32-6 6 6-2 12-10 15-9 3-7 13-17 12-9-1-11-13-5-21Z"
        fill="#7ed957"
      />
      <path
        d="M72 66c9-7 22-4 26 4 3 8-5 17-16 19-10 2-17-4-17-11 0-5 3-9 7-12Z"
        fill="#7ed957"
      />
      <path d="M62 24c6-4 15-3 18 2 2 4-3 8-9 8s-12-6-9-10Z" fill="#7ed957" />
      <circle cx="60" cy="60" r="46" fill="none" stroke="#1485c2" strokeWidth="4" />
    </svg>
  );
}

export function GlobeSays({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-end gap-3">
      <Globe className="size-20 sm:size-24" />
      <div className="hus-card hus-rise relative mb-3 max-w-xl px-4 py-3 text-lg font-bold">
        <span
          aria-hidden="true"
          className="absolute bottom-4 -left-[9px] size-4 rotate-45 border-b-2 border-l-2 border-(--hus-line) bg-(--ui-background)"
        />
        {children}
      </div>
    </div>
  );
}
