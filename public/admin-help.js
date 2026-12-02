export function initializeAdminHelp(guide, canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
  if (!guide) return;
  const items = [...guide.querySelectorAll('.catalog-help-item')];
  const closeOthers = item => items.forEach(other => { if (other !== item) other.open = false; });
  for (const item of items) {
    item.open = false;
    item.querySelector('summary').addEventListener('click', event => {
      event.preventDefault();
      const opening = !item.open;
      closeOthers(item);
      item.open = opening;
    });
    item.addEventListener('pointerenter', event => {
      if (!guide.open || event.pointerType === 'touch' || !canHover()) return;
      closeOthers(item);
      item.open = true;
    });
    item.addEventListener('toggle', () => { if (item.open) closeOthers(item); });
  }
  guide.addEventListener('toggle', event => {
    if (event.target === guide && !guide.open) items.forEach(item => { item.open = false; });
  });
}
