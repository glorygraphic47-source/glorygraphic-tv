export type NavDirection = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getNavigationRoot(): HTMLElement {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(
    (el) => {
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden';
    }
  );
  if (dialogs.length > 0) {
    return dialogs[dialogs.length - 1];
  }
  return document.body;
}

function isElementVisibleAndFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  return true;
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementVisibleAndFocusable
  );
}

function isClippedInForeignScroll(
  cand: HTMLElement,
  candRect: DOMRect,
  curScrollParent: Element | null
): boolean {
  const candScrollParent = cand.closest('.scroll-fluid-y, .scroll-fluid');
  if (!candScrollParent || candScrollParent === curScrollParent) return false;
  const sRect = candScrollParent.getBoundingClientRect();
  return (
    candRect.bottom <= sRect.top + 2 ||
    candRect.top >= sRect.bottom - 2 ||
    candRect.right <= sRect.left + 2 ||
    candRect.left >= sRect.right - 2
  );
}

function findNextSpatialElement(
  current: HTMLElement,
  candidates: HTMLElement[],
  dir: NavDirection
): HTMLElement | null {
  const curRect = current.getBoundingClientRect();
  const curCx = curRect.left + curRect.width / 2;
  const curCy = curRect.top + curRect.height / 2;
  const curScrollParent = current.closest('.scroll-fluid-y, .scroll-fluid');

  let best: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const cand of candidates) {
    if (cand === current) continue;
    const r = cand.getBoundingClientRect();
    if (isClippedInForeignScroll(cand, r, curScrollParent)) continue;

    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    let primaryDist = 0;
    let orthoDist = 0;
    let orthoOverlap = false;

    if (dir === 'down') {
      if (cy <= curCy + 4) continue;
      primaryDist = Math.max(0, r.top - curRect.bottom) + (cy - curCy) * 0.25;
      orthoOverlap = r.right > curRect.left + 4 && r.left < curRect.right - 4;
      orthoDist = orthoOverlap ? Math.abs(cx - curCx) * 0.35 : Math.abs(cx - curCx);
    } else if (dir === 'up') {
      if (cy >= curCy - 4) continue;
      primaryDist = Math.max(0, curRect.top - r.bottom) + (curCy - cy) * 0.25;
      orthoOverlap = r.right > curRect.left + 4 && r.left < curRect.right - 4;
      orthoDist = orthoOverlap ? Math.abs(cx - curCx) * 0.35 : Math.abs(cx - curCx);
    } else if (dir === 'right') {
      if (cx <= curCx + 4) continue;
      primaryDist = Math.max(0, r.left - curRect.right) + (cx - curCx) * 0.25;
      orthoOverlap = r.bottom > curRect.top + 4 && r.top < curRect.bottom - 4;
      orthoDist = orthoOverlap ? Math.abs(cy - curCy) * 0.35 : Math.abs(cy - curCy);
    } else {
      if (cx >= curCx - 4) continue;
      primaryDist = Math.max(0, curRect.left - r.right) + (curCx - cx) * 0.25;
      orthoOverlap = r.bottom > curRect.top + 4 && r.top < curRect.bottom - 4;
      orthoDist = orthoOverlap ? Math.abs(cy - curCy) * 0.35 : Math.abs(cy - curCy);
    }

    let score = primaryDist + orthoDist * (orthoOverlap ? 1.15 : 2.35);

    // Favor staying inside the same scrollable list when stepping up/down (countries, sports, bouquet)
    if (
      curScrollParent &&
      (dir === 'up' || dir === 'down') &&
      cand.closest('.scroll-fluid-y, .scroll-fluid') === curScrollParent
    ) {
      score *= 0.55;
    }

    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

function mapKeyToDirection(key: string): NavDirection | null {
  switch (key) {
    case 'ArrowUp':
    case 'Up':
      return 'up';
    case 'ArrowDown':
    case 'Down':
      return 'down';
    case 'ArrowLeft':
    case 'Left':
      return 'left';
    case 'ArrowRight':
    case 'Right':
      return 'right';
    default:
      return null;
  }
}

export function initTvRemoteNavigation(): () => void {
  const enableTvFocusClass = () => {
    document.documentElement.classList.add('tv-nav-active');
  };
  const disableTvFocusClass = () => {
    document.documentElement.classList.remove('tv-nav-active');
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;

    // Smart TV OK / Center button aliases
    if (e.key === 'Select' || e.key === 'DPadCenter') {
      enableTvFocusClass();
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== document.body && typeof active.click === 'function') {
        e.preventDefault();
        active.click();
      }
      return;
    }

    if (e.key === 'Tab') {
      enableTvFocusClass();
      return;
    }

    const dir = mapKeyToDirection(e.key);
    if (!dir) return;

    const activeEl = document.activeElement as HTMLElement | null;
    const tag = activeEl?.tagName ?? '';

    // Inside text input/textarea: let Left/Right move text cursor, allow Up/Down to leave input smoothly
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (dir === 'left' || dir === 'right') return;
    }
    if (tag === 'SELECT') {
      return;
    }

    enableTvFocusClass();

    const root = getNavigationRoot();
    const candidates = getFocusableElements(root);
    if (candidates.length === 0) return;

    const isInsideRoot = activeEl && activeEl !== document.body && root.contains(activeEl);
    if (!isInsideRoot) {
      e.preventDefault();
      const firstInView =
        candidates.find((c) => {
          const r = c.getBoundingClientRect();
          return r.bottom > 0 && r.top < window.innerHeight;
        }) ?? candidates[0];
      firstInView.focus({ preventScroll: true });
      firstInView.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
      return;
    }

    const nextEl = findNextSpatialElement(activeEl, candidates, dir);
    if (nextEl) {
      e.preventDefault();
      nextEl.focus({ preventScroll: true });
      nextEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
      return;
    }

    // If at edge of a scrollable list or page, allow natural scroll in that direction
    const scrollBox = activeEl.closest('.scroll-fluid-y');
    if (scrollBox && (dir === 'up' || dir === 'down')) {
      e.preventDefault();
      scrollBox.scrollBy({ top: dir === 'down' ? 120 : -120, behavior: 'auto' });
    }
  };

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('pointerdown', disableTvFocusClass, { passive: true });
  window.addEventListener('mousedown', disableTvFocusClass, { passive: true });

  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('pointerdown', disableTvFocusClass);
    window.removeEventListener('mousedown', disableTvFocusClass);
    disableTvFocusClass();
  };
}
