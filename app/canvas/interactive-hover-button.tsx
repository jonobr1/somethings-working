import { ExternalIcon } from './external-icon';

// Dillion Verma's Magic UI Interactive Hover Button, adapted for an external
// link and the canvas stylesheet. https://magicui.design/docs/components/interactive-hover-button
export function InteractiveHoverButton({ href, children }: { href: string; children: string }) {
  return (
    <a className="interactive-hover-button" href={href} target="_blank" rel="noopener noreferrer">
      <span className="button-label">{children}</span>
      <span className="button-hover" aria-hidden="true">{children}</span>
      <ExternalIcon />
    </a>
  );
}
