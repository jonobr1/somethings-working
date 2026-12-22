// Dillion Verma's Magic UI Interactive Hover Button, adapted for an external
// link and the canvas stylesheet. https://magicui.design/docs/components/interactive-hover-button
export function InteractiveHoverButton({ href, children }: { href: string; children: string }) {
  return (
    <a className="interactive-hover-button" href={href} target="_blank" rel="noopener noreferrer">
      <span className="button-label">{children}</span>
      <span className="button-hover" aria-hidden="true">
        {children}
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12h14m-7-7 7 7-7 7" />
        </svg>
      </span>
    </a>
  );
}
