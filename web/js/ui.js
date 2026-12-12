// SPDX-License-Identifier: GPL-3.0-or-later
// h('div.classe', {atributos}, filhos...) — cria elementos sem innerHTML (sem risco de injeção)
export function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function render(...nodes) {
  const app = document.getElementById('app');
  app.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
  window.scrollTo(0, 0);
  // Leitor de tela: anuncia a tela nova levando o foco para o título dela
  const title = app.querySelector('h1');
  if (title && !app.contains(document.activeElement)) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}

let toastTimer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

export function confirmDialog(text) { return window.confirm(text); }

export const LABELS = {
  genero: { mulher: 'Mulher', homem: 'Homem', nao_binario: 'Não binário' },
  interesse: { mulher: 'Mulheres', homem: 'Homens', nao_binario: 'Pessoas não binárias' },
  orientacao: { hetero: 'Hétero', gay: 'Gay', lesbica: 'Lésbica', bi: 'Bi', pan: 'Pan', assexual: 'Assexual', demissexual: 'Demissexual', queer: 'Queer', questionando: 'Descobrindo', outra: 'Outra' },
  intencao: { serio: 'Algo sério', casual: 'Algo casual', amizade: 'Amizade', descobrindo: 'Ainda descobrindo' },
};

export function busy(button, fn) {
  return async (e) => {
    e?.preventDefault?.();
    if (button.disabled) return;
    button.disabled = true;
    try { await fn(e); } catch (err) { toast(err.message); } finally { button.disabled = false; }
  };
}
