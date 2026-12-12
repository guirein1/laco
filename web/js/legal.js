// SPDX-License-Identifier: GPL-3.0-or-later
// Preenche as páginas legais com os dados desta instância (controlador, encarregado, prazos).
const inst = await fetch('/api/instancia').then((r) => r.json()).catch(() => null);
for (const el of document.querySelectorAll('[data-i]')) {
  const v = inst && el.dataset.i.split('.').reduce((o, k) => o?.[k], inst);
  el.textContent = v ?? 'não informado';
  if (el.hasAttribute('data-mailto') && v) el.href = `mailto:${v}`;
  if (el.hasAttribute('data-link') && v) el.href = v;
}
