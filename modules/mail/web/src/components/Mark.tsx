// The Obento mark: the outlined box with its three compartments, and the name beside it
// (household/templates/record/record.html).

export function BoxGlyph({ className = "size-6" }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="1.5" y="1.5" width="25" height="25" rx="5" />
        <line x1="14" y1="1.5" x2="14" y2="26.5" />
        <line x1="14" y1="12" x2="26.5" y2="12" />
      </g>
    </svg>
  );
}

export function Mark({ title }: { readonly title: string }) {
  return (
    <span className="inline-flex items-center gap-2.5 text-ink">
      <BoxGlyph />
      <span className="font-serif text-xl font-medium tracking-tight">{title}</span>
    </span>
  );
}
