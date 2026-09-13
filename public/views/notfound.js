import { el, clear } from '../utils/dom.js';

// Unknown hash: show explicit not-found feedback with a way back, instead of
// silently rewriting the URL to #deals (the user's destination would vanish).
export function renderNotFound(container, viewName) {
  clear(container);
  container.appendChild(el('h2', { className: 'view-title' }, 'Page not found'));
  container.appendChild(el('p', { className: 'quiet' }, `There is no page called \u201c#${viewName}\u201d. The link may be stale or mistyped.`));
  container.appendChild(el('a', { className: 'btn btn-primary', href: '#deals' }, 'Go to Deals'));
}
