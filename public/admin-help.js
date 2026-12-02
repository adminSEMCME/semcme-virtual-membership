export function initializeAdminHelp(guide, canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
  if (!guide) return;
  const items = [...guide.querySelectorAll('.catalog-help-item')];
  function setOpen(item, open) {
    item.classList.toggle('is-open', open);
    item.querySelector('.catalog-help-heading').setAttribute('aria-expanded', String(open));
    item.querySelector('.catalog-help-content').inert = !open;
  }
  function open(item) {
    if (!guide.open) return;
    items.forEach(other => setOpen(other, other === item));
  }
  for (const item of items) {
    const heading = item.querySelector('.catalog-help-heading');
    setOpen(item, false);
    item.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'touch' && canHover()) open(item);
    });
    item.addEventListener('pointerleave', () => setOpen(item, false));
    // Keyboard users can read help by tabbing to its heading, without click-to-toggle behavior.
    heading.addEventListener('focus', () => { if (heading.matches(':focus-visible')) open(item); });
    item.addEventListener('focusout', event => { if (!item.contains(event.relatedTarget)) setOpen(item, false); });
    heading.addEventListener('keydown', event => { if (event.key === 'Escape') setOpen(item, false); });
  }
  guide.addEventListener('toggle', event => {
    if (event.target === guide && !guide.open) items.forEach(item => setOpen(item, false));
  });
}
