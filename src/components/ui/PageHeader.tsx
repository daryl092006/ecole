'use client';

import { Children, isValidElement, useRef, useSyncExternalStore, type ReactNode } from 'react';

interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  children?: ReactNode;
  groupSecondaryActions?: boolean;
}

function subscribeToMobile(callback: () => void) {
  const media = window.matchMedia('(max-width: 768px)');
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

const mobileViewport = () => window.matchMedia('(max-width: 768px)').matches;
const serverViewport = () => false;

export default function PageHeader({ eyebrow, title, description, children, groupSecondaryActions = false }: PageHeaderProps) {
  const mobile = useSyncExternalStore(subscribeToMobile, mobileViewport, serverViewport);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const primary: ReactNode[] = [];
  const secondary: ReactNode[] = [];
  for (const action of Children.toArray(children)) {
    if (isValidElement<{ className?: string }>(action) && action.props.className?.split(/\s+/).includes('btn-primary')) primary.push(action);
    else secondary.push(action);
  }
  const grouped = secondary.length > 1 && (groupSecondaryActions || (mobile && primary.length > 0));
  const closeActions = () => {
    if (disclosure.current?.open) {
      disclosure.current.open = false;
      disclosure.current.querySelector('summary')?.focus();
    }
  };

  return (
    <header className="page-intro workspace-page-header">
      <div className="page-header-copy">
        {eyebrow && <span className="page-eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {(primary.length > 0 || secondary.length > 0) && <div className="btn-group page-header-actions">
        {grouped ? <details className="page-secondary-actions" ref={disclosure} onKeyDown={event => {
          if (event.key === 'Escape' && disclosure.current?.open) { event.preventDefault(); closeActions(); }
        }}>
          <summary className="btn btn-outline">Autres actions</summary>
          <div className="page-secondary-list" onClick={event => {
            if (event.target instanceof Element && event.target.closest('button:not(:disabled), a[href]')) closeActions();
          }}>{secondary}</div>
        </details> : secondary}
        {primary}
      </div>}
    </header>
  );
}
