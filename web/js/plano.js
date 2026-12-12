// SPDX-License-Identifier: GPL-3.0-or-later
// Página do contato de confiança. Não precisa de conta: o token vem depois do #,
// então não aparece nos logs do servidor nem é mandado para outros sites.
import { h, render } from './ui.js';

const quando = (d) => new Date(d).toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const hora = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

async function carregar() {
  const token = location.hash.slice(1);
  const res = token ? await fetch(`/api/plano-compartilhado/${encodeURIComponent(token)}`).catch(() => null) : null;
  if (!res || !res.ok) {
    const erro = res ? (await res.json().catch(() => ({}))).erro : 'Sem conexão. Tentando de novo…';
    return render(h('header.hero', h('h1', 'Laço')), h('section.card.publico', h('p', erro || 'Este link não existe ou já expirou.')));
  }
  const p = await res.json();
  const estados = {
    combinado: ['O encontro ainda não começou.', ''],
    em_andamento: ['O encontro está acontecendo.', ''],
    tudo_bem: [`${p.pessoa} disse que está tudo bem${p.tudo_bem_em ? ` (${hora(p.tudo_bem_em)})` : ''}.`, 'ok'],
    chegou_bem: [`${p.pessoa} confirmou que chegou bem${p.chegou_em ? ` (${hora(p.chegou_em)})` : ''}.`, 'ok'],
    alerta: [`Alerta: ${p.pessoa} ${p.alerta}.`, 'alerta-forte'],
    cancelado: ['O plano foi cancelado.', ''],
    encerrado: [`${p.pessoa} parou de compartilhar este plano.`, ''],
  };
  const [texto, cls] = estados[p.situacao] || ['', ''];
  const y = window.scrollY;
  render(
    h('header.hero', h('img', { src: '/icone.svg', alt: '', width: 56, height: 56 }), h('h1', 'Plano de encontro')),
    h('section.card.publico',
      h('p', `Oi, ${p.contato}. ${p.pessoa} escolheu você como contato de confiança.`),
      h('p', { class: `estado ${cls}` }, texto),
      p.alerta_em && p.situacao !== 'alerta' && h('p.pequeno', `Houve um alerta às ${hora(p.alerta_em)} (${p.alerta}). A resposta veio depois.`)),
    p.situacao === 'alerta' && h('section.card',
      h('h2', 'O que fazer'),
      h('ol',
        h('li', `Ligue ou mande mensagem para ${p.pessoa}.`),
        h('li', 'Se não conseguir falar e achar que há perigo, ligue 190 (Polícia Militar) e passe o lugar e o horário abaixo.'),
        h('li', 'Em caso de violência contra a mulher, o 180 também atende, 24 horas.'))),
    h('section.card.ficha',
      h('dl',
        h('dt', 'Com quem'), h('dd', p.com),
        h('dt', 'Onde'), h('dd', p.local),
        h('dt', 'Quando'), h('dd', quando(p.inicio)),
        h('dt', 'Volta prevista'), h('dd', quando(p.volta_ate)))),
    h('p.pequeno', `Esta página se atualiza sozinha. Os dados são apagados em ${new Date(p.apagado_em).toLocaleDateString('pt-BR')}. `,
      'O Laço é um app de relacionamento aberto; você não precisa de conta para ver isto.'),
  );
  window.scrollTo(0, y);
}

carregar();
setInterval(carregar, 60 * 1000);
window.addEventListener('hashchange', carregar);
