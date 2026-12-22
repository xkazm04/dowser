// The bar at the top of every tab: the mark, the wordmark, the tab's name, then the page's own controls at the right.
// One component, so the tabs read as one product. The name is the page's h1 unless the page has a headline of its own.
import React from 'react';
import { Mark } from './Brand.jsx';

/**
 * @param {{title: string, heading?: boolean, className?: string, children?: React.ReactNode}} props
 *   `heading`: false when the page renders its own h1 below the bar; the tab's name is then plain text.
 */
export function PageBar({ title, heading = true, className = '', children }) {
  const Name = heading ? 'h1' : 'span';
  return (
    <header className={`dwr-page__bar${className ? ` ${className}` : ''}`}>
      <Mark size={24} /><span className="dwr-wordmark">Dowser</span><Name className="dwr-page__tab">{title}</Name>
      {children}
    </header>
  );
}
