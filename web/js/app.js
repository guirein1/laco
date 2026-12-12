// SPDX-License-Identifier: GPL-3.0-or-later
// App web do Laço. JavaScript puro, sem etapa de build, para carregar rápido em celular de entrada.
import { api, live, ApiError } from './api.js';
import { h, render, toast, busy, LABELS } from './ui.js';

let me = null;
let stopLive = null;
let currentView = null;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// ---------- roteamento ----------
const routes = {
  '': home, entrar: entrar, perfil: perfil, hoje: hoje, curtidas: curtidas,
  conversas: conversas, conversa: conversa, encontro: encontro, conta: conta, algoritmo: algoritmo, moderacao: moderacao,
  verificacao: verificacao, verificacoes: verificacoes, consentimento: consentimento, moderar: moderar, contas: contas,
};

async function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  const view = routes[name] || home;
  currentView = { name, arg };
  try {
    if (!['entrar', 'algoritmo', 'contas', ''].includes(name)) await ensureMe();
    if (me?.status === 'suspended' && name !== 'conta') return suspensa();
    if (me?.consentimento_pendente && !['consentimento', 'conta', 'algoritmo', 'entrar'].includes(name)) return go('consentimento');
    if (me && !me.perfil_completo && !['perfil', 'conta', 'algoritmo', 'contas', 'entrar', 'consentimento'].includes(name) && !(me.admin && ['moderacao', 'moderar'].includes(name))) return go('perfil');
    if (me?.perfil_completo && !me.idade_verificada && !['verificacao', 'perfil', 'conta', 'algoritmo', 'entrar', 'consentimento'].includes(name)
      && !(me.admin && ['moderacao', 'verificacoes', 'moderar'].includes(name))) return go('verificacao');
    updateNav(name);
    if (me?.avisos?.length) mostrarAviso(me.avisos.shift());
    await view(arg);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { me = null; return go('entrar'); }
    render(h('section.card', h('p', err.message), h('button', { onclick: route }, 'Tentar de novo')));
  }
}

function go(path) {
  if (location.hash === '#/' + path) route(); else location.hash = '#/' + path;
}

async function ensureMe(force = false) {
  if (me && !force) return me;
  me = await api.get('/eu');
  if (!stopLive) { stopLive = live(onLiveEvent); perguntasPendentes(); }
  return me;
}

function updateNav(name) {
  const nav = document.getElementById('nav');
  nav.hidden = !me || !me.perfil_completo || !me.idade_verificada || me.status === 'suspended';
  const tab = ['conversa', 'encontro'].includes(name) ? 'conversas' : name;
  for (const a of nav.querySelectorAll('a')) {
    a.classList.toggle('ativo', a.dataset.tab === tab);
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

function onLiveEvent(ev) {
  if (ev.tipo === 'mensagem' && currentView?.name === 'conversa' && currentView.arg === ev.conversa) {
    appendMessage(ev.mensagem);
    return;
  }
  if (ev.tipo === 'seguranca') return perguntasPendentes();
  if (ev.tipo === 'aviso') { mostrarAviso(ev.aviso); return ensureMe(true); }
  if (ev.tipo === 'plano') {
    if (currentView?.name === 'encontro' && currentView.arg === ev.conversa) return route();
    return toast('O plano de encontro mudou. Veja na conversa.');
  }
  if (ev.tipo === 'match') toast('Vocês se curtiram! A conversa já está aberta.');
  if (ev.tipo === 'curtida') toast('Alguém curtiu você. Veja em Curtidas.');
  if (ev.tipo === 'mensagem') toast('Nova mensagem.');
  if (['conversas', 'curtidas'].includes(currentView?.name)) route();
  if (ev.tipo === 'encerrada' && currentView?.name === 'conversa' && currentView.arg === ev.conversa) route();
}

// Aviso da moderação (ex.: foto removida). Some depois que a pessoa fecha.
function mostrarAviso(aviso) {
  if (document.getElementById(`aviso-${aviso.id}`)) return;
  const dlg = h('dialog', { id: `aviso-${aviso.id}`, role: 'alertdialog', 'aria-labelledby': `aviso-t-${aviso.id}` },
    h('form', { method: 'dialog' },
      h('h2', { id: `aviso-t-${aviso.id}` }, aviso.tipo === 'foto_removida' ? 'Uma foto sua foi removida' : 'Aviso'),
      h('p', aviso.texto),
      h('div.acoes', aviso.tipo === 'foto_removida' && h('a.botao.secundario', { href: '#/perfil', onclick: () => dlg.close() }, 'Ver meu perfil'),
        h('button', { type: 'submit' }, 'Entendi'))));
  dlg.addEventListener('close', () => { dlg.remove(); api.post(`/eu/avisos/${aviso.id}/visto`).catch(() => {}); });
  document.body.append(dlg);
  dlg.showModal();
}

window.addEventListener('hashchange', route);
route();

// ---------- telas ----------

async function home() {
  try { await ensureMe(); } catch { return entrar(); }
  go(me.perfil_completo ? 'hoje' : 'perfil');
}

async function entrar() {
  document.getElementById('nav').hidden = true;
  const inst = await api.get('/instancia').catch(() => null);
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', placeholder: 'seu@email.com', inputMode: 'email' });
  const btn = h('button', { type: 'submit' }, 'Receber código');
  const form = h('form.card', h('label', 'Seu e-mail', email), btn);
  form.onsubmit = busy(btn, async () => {
    await api.post('/entrar/codigo', { email: email.value });
    codigo(email.value);
  });
  render(
    h('header.hero', h('img', { src: '/icone.svg', alt: '', width: 72, height: 72 }), h('h1', 'Laço'),
      h('p', 'Poucas pessoas por dia, escolhidas com transparência. Nada aqui é pago para ter mais chance.')),
    form,
    inst && h('section.card.ficha',
      h('h2', 'Sobre esta instância'),
      h('dl',
        h('dt', 'Nome'), h('dd', inst.nome),
        h('dt', 'Quem administra'), h('dd', inst.administracao),
        h('dt', 'Onde ficam os dados'), h('dd', inst.onde_ficam_os_dados),
        h('dt', 'Responsável pelos dados'), h('dd', inst.controlador),
        h('dt', 'Encarregado (DPO)'), h('dd', inst.encarregado.nome, inst.encarregado.email && ` · ${inst.encarregado.email}`),
        h('dt', 'Licença'), h('dd', inst.licenca)),
      h('a', { href: '#/algoritmo' }, 'Como as sugestões são escolhidas')),
    h('p.pequeno', 'Só para maiores de 18 anos. ', h('a', { href: '/termos.html' }, 'Termos de uso'), ' · ',
      h('a', { href: '/privacidade.html' }, 'Política de privacidade')),
  );
  email.focus();
}

function codigo(email) {
  const input = h('input', { inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, pattern: '\\d{6}', required: true, placeholder: '000000' });
  const btn = h('button', { type: 'submit' }, 'Entrar');
  const form = h('form.card', h('p', 'Mandamos um código de 6 dígitos para ', h('strong', email), '.'), h('label', 'Código', input), btn,
    h('button.link', { type: 'button', onclick: () => entrar() }, 'Usar outro e-mail'));
  form.onsubmit = busy(btn, async () => {
    const r = await api.post('/entrar/verificar', { email, codigo: input.value });
    me = null;
    await ensureMe(true);
    go(r.perfil_completo ? 'hoje' : 'perfil');
  });
  render(h('h1', 'Confira seu e-mail'), form);
  input.focus();
}

// Aceite dos termos e consentimento específico para dados sensíveis (LGPD art. 11).
// Aparece no primeiro acesso, quando os termos mudam e depois de retirar o consentimento.
function consentimento() {
  document.getElementById('nav').hidden = true;
  const c = me.consentimento;
  const atualizou = c.termos_versao_aceita && c.termos_versao_aceita !== c.versao_termos_atual;
  const termos = h('input', { type: 'checkbox', required: true, checked: !atualizou && Boolean(c.termos_aceitos_em) });
  const sensiveis = h('input', { type: 'checkbox', required: true, checked: Boolean(c.dados_sensiveis_em) });
  const btn = h('button', { type: 'submit' }, 'Continuar');
  const form = h('form',
    atualizou && h('p.aviso', 'Os termos ou a política de privacidade mudaram. Leia e aceite de novo para continuar.'),
    h('section.card', h('h2', 'Termos e privacidade'),
      h('p', 'Leia a ', h('a', { href: '/privacidade.html', target: '_blank' }, 'política de privacidade'), ' e os ',
        h('a', { href: '/termos.html', target: '_blank' }, 'termos de uso'), '.'),
      h('label.inline', termos, ' Li e aceito os termos de uso e a política de privacidade.')),
    h('section.card', h('h2', 'Dados sensíveis'),
      h('p', 'Para sugerir pessoas, o Laço usa o seu ', h('strong', 'gênero'), ', ', h('strong', 'por quem você tem interesse'), ' e a sua ',
        h('strong', 'intenção'), '. A lei trata isso como dado sensível, porque revela a sua vida sexual.'),
      h('ul.pequeno',
        h('li', 'Usamos só para filtrar sugestões dos dois lados. Seu interesse não aparece no seu perfil.'),
        h('li', 'Não vendemos, não compartilhamos e não usamos para anúncios.'),
        h('li', 'Você pode retirar esta autorização a qualquer momento em Conta → Seus dados. Aí você sai das sugestões.')),
      h('label.inline', sensiveis, ' Autorizo o uso do meu gênero, interesse e intenção para as sugestões.')),
    h('div.acoes', btn));
  form.onsubmit = busy(btn, async () => {
    await api.post('/eu/consentimento', { termos: true, dados_sensiveis: true });
    await ensureMe(true);
    go(me.perfil_completo ? 'hoje' : 'perfil');
  });
  render(h('h1', 'Antes de começar'), form,
    h('p.pequeno', 'Não quer aceitar? Você ainda pode ', h('a', { href: '#/conta' }, 'baixar seus dados ou apagar a conta'), '.'));
}

function checkboxes(name, options, selected) {
  return h('div.opcoes', Object.entries(options).map(([v, label]) =>
    h('label.chip', h('input', { type: 'checkbox', name, value: v, checked: selected.includes(v) }), label)));
}
function radios(name, options, selected) {
  return h('div.opcoes', Object.entries(options).map(([v, label]) =>
    h('label.chip', h('input', { type: 'radio', name, value: v, checked: selected === v, required: true }), label)));
}

async function perfil() {
  await ensureMe(true);
  const perguntas = await api.get('/perguntas');
  const novo = !me.perfil_completo;
  const f = {};
  f.nome = h('input', { value: me.nome || '', maxLength: 40, required: true });
  f.nascimento = h('input', { type: 'date', value: me.nascimento || '', required: true, disabled: Boolean(me.nascimento) });
  f.cidade = h('input', { value: me.cidade || '', required: true, placeholder: 'Ex.: Curitiba' });
  f.identidade = h('input', { value: me.identidade_genero || '', maxLength: 40, placeholder: 'Ex.: mulher trans, gênero fluido, agênero' });
  f.pronomes = h('input', { value: me.pronomes || '', maxLength: 30, list: 'pronomes-sugestoes', placeholder: 'Ex.: ela/dela' });
  f.mostrarOrientacao = h('input', { type: 'checkbox', checked: me.mostrar_orientacao });
  f.bio = h('textarea', { maxLength: 500, rows: 3, placeholder: 'Conte um pouco sobre você' }, me.bio || '');
  f.idadeMin = h('input', { type: 'number', min: 18, max: 99, value: me.idade_min });
  f.idadeMax = h('input', { type: 'number', min: 18, max: 99, value: me.idade_max });
  f.dist = h('input', { type: 'number', min: 1, max: 500, value: me.distancia_max_km });
  let localizacao;
  const locStatus = h('span.pequeno', me.tem_localizacao ? 'Localização aproximada salva.' : 'Sem localização: você vê pessoas da mesma cidade.');
  const locBtn = h('button.secundario', { type: 'button' }, 'Usar minha localização aproximada');
  locBtn.onclick = () => navigator.geolocation?.getCurrentPosition(
    (p) => { localizacao = { lat: p.coords.latitude, lon: p.coords.longitude }; locStatus.textContent = 'Localização pronta. Guardamos só o bairro aproximado (~1 km).'; },
    () => toast('Não consegui pegar a localização.'), { maximumAge: 600000, timeout: 10000 });

  const fotos = h('div.fotos');
  const drawPhotos = () => {
    fotos.replaceChildren(...me.fotos.map((p) => h('div.foto',
      h('img', { src: p.url, alt: p.descricao || 'Sua foto, sem descrição', loading: 'lazy' }),
      h('input.descricao', { value: p.descricao || '', maxLength: 200, placeholder: 'Descreva a foto', 'aria-label': 'Descrição da foto para leitor de tela',
        onchange: async (e) => {
          try { await api.put(`/eu/fotos/${p.id}`, { descricao: e.target.value }); p.descricao = e.target.value.trim() || null; toast('Descrição salva.'); } catch (err) { toast(err.message); }
        } }),
      p.em_analise && h('span.analise', { title: 'Só você vê esta foto até a moderação olhar.' }, 'Em análise'),
      h('button.remover', { type: 'button', 'aria-label': 'Remover foto', onclick: async () => {
        try { await api.del(`/eu/fotos/${p.id}`); me.fotos = me.fotos.filter((x) => x.id !== p.id); drawPhotos(); } catch (e) { toast(e.message); }
      } }, '×'))),
    me.fotos.length < 6 && h('label.foto.adicionar', '+ Foto',
      h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (e) => {
        const file = e.target.files[0]; if (!file) return;
        toast('Enviando foto…');
        try { const f = await api.upload('/eu/fotos', file); me.fotos.push(f); drawPhotos(); if (f.aviso) toast(f.aviso); } catch (err) { toast(err.message); }
      } })));
  };
  drawPhotos();

  const respostas = new Map(me.respostas.map((r) => [r.pergunta_id, r]));
  const perguntasEl = perguntas.map((q) => {
    const r = respostas.get(q.id);
    const sel = h('select', { 'data-q': q.id }, h('option', { value: '' }, 'Prefiro não responder'),
      q.opcoes.map((o, i) => h('option', { value: i, selected: r?.opcao === i }, o)));
    const imp = h('input', { type: 'checkbox', checked: r?.importante });
    return { q, sel, imp, el: h('div.pergunta', h('label', q.texto, sel), h('label.pequeno.inline', imp, ' Isso é importante para mim')) };
  });

  const btn = h('button', { type: 'submit' }, novo ? 'Concluir cadastro' : 'Salvar');
  const form = h('form',
    h('section.card', h('h2', 'Fotos'), h('p.pequeno', 'Pelo menos 1. Tiramos a localização escondida das fotos automaticamente. A descrição é lida para quem usa leitor de tela.'), fotos),
    h('section.card', h('h2', 'Sobre você'),
      h('label', 'Nome', f.nome),
      h('label', 'Data de nascimento', f.nascimento, me.nascimento && h('span.pequeno', 'Não pode ser alterada.')),
      h('fieldset', h('legend', 'Para as sugestões, você aparece como'), radios('genero', LABELS.genero, me.genero),
        h('p.pequeno', 'É o que os outros filtram em "interesse em". Para dizer com suas palavras, use o campo abaixo.')),
      h('label', 'Como você descreve seu gênero (opcional)', f.identidade),
      h('label', 'Pronomes (opcional)', f.pronomes,
        h('datalist', { id: 'pronomes-sugestoes' }, ['ela/dela', 'ele/dele', 'elu/delu', 'qualquer pronome'].map((v) => h('option', { value: v })))),
      h('fieldset', h('legend', 'Orientação (opcional)'), checkboxes('orientacao', LABELS.orientacao, me.orientacao || []),
        h('label.pequeno.inline', f.mostrarOrientacao, ' Mostrar no meu perfil'),
        h('p.pequeno', 'Não muda quem você vê. Se não marcar "mostrar", ninguém vê.')),
      h('label', 'Cidade', f.cidade),
      h('div', locBtn, ' ', locStatus),
      h('label', 'Bio', f.bio)),
    h('section.card', h('h2', 'O que você procura'),
      h('fieldset', h('legend', 'Intenção'), radios('intencao', LABELS.intencao, me.intencao),
        h('p.pequeno', 'Usada como filtro dos dois lados: só aparece quem busca algo compatível.')),
      h('fieldset', h('legend', 'Interesse em'), checkboxes('interesse', LABELS.interesse, me.interesse)),
      h('div.linha', h('label', 'Idade mínima', f.idadeMin), h('label', 'Idade máxima', f.idadeMax), h('label', 'Distância (km)', f.dist))),
    h('section.card', h('h2', 'Perguntas'), h('p.pequeno', 'As respostas iguais entram no "por que você está vendo isso".'), perguntasEl.map((p) => p.el)),
    h('div.acoes', btn));

  form.onsubmit = busy(btn, async () => {
    const val = (n) => form.querySelector(`input[name=${n}]:checked`)?.value;
    const interesse = [...form.querySelectorAll('input[name=interesse]:checked')].map((i) => i.value);
    if (!interesse.length) throw new Error('Escolha por quem você tem interesse.');
    if (!me.fotos.length) throw new Error('Adicione pelo menos uma foto.');
    await api.put('/eu/perfil', {
      nome: f.nome.value, nascimento: me.nascimento || f.nascimento.value, genero: val('genero'), interesse,
      intencao: val('intencao'), cidade: f.cidade.value, bio: f.bio.value,
      identidade_genero: f.identidade.value, pronomes: f.pronomes.value,
      orientacao: [...form.querySelectorAll('input[name=orientacao]:checked')].map((i) => i.value), mostrar_orientacao: f.mostrarOrientacao.checked,
      idade_min: Number(f.idadeMin.value), idade_max: Number(f.idadeMax.value), distancia_max_km: Number(f.dist.value),
      ...(localizacao ? { localizacao } : {}),
    });
    await api.put('/eu/respostas', {
      respostas: perguntasEl.filter((p) => p.sel.value !== '').map((p) => ({ pergunta_id: p.q.id, opcao: Number(p.sel.value), importante: p.imp.checked })),
    });
    await ensureMe(true);
    toast('Perfil salvo.');
    go(novo ? 'hoje' : 'conta');
  });

  render(h('h1', novo ? 'Monte seu perfil' : 'Editar perfil'), form);
}

function profileView(p, { onLike, likedPart } = {}) {
  const likeBtn = (tipo, ref, label) => onLike && h('button.curtir-parte', { type: 'button', 'aria-label': label, onclick: () => onLike(tipo, ref) }, '♥');
  return h('article.perfil',
    h('header', h('h2', p.nome, p.idade && h('span.idade', `, ${p.idade}`), p.pronomes && h('span.pronomes', ` (${p.pronomes})`),
      p.telefone_confirmado && h('span.selo', { title: 'Telefone confirmado por SMS' }, ' ✓ telefone')),
      h('p.meta', [p.identidade_genero, LABELS.intencao[p.intencao], p.distancia || p.cidade].filter(Boolean).join(' · ')),
      p.orientacao?.length > 0 && h('p.meta', p.orientacao.map((o) => LABELS.orientacao[o]).join(', '))),
    p.fotos.map((f, i) => h('figure', h('img', { src: f.url, alt: f.descricao || `Foto ${i + 1} de ${p.nome}, sem descrição`, loading: i ? 'lazy' : 'eager' }),
      likeBtn('foto', f.id, 'Curtir esta foto'),
      likedPart?.tipo === 'foto' && likedPart.ref === f.id && h('figcaption', 'Curtiu esta foto'))),
    p.bio && h('p.bio', p.bio),
    p.respostas.map((r) => h('div.resposta', h('p.pequeno', r.pergunta), h('p', r.resposta),
      likeBtn('resposta', String(r.pergunta_id), 'Curtir esta resposta'),
      likedPart?.tipo === 'resposta' && likedPart.ref === String(r.pergunta_id) && h('p.pequeno.destaque', 'Curtiu esta resposta'))));
}

function likeDialog(pessoa, tipo, ref, after) {
  const comment = h('textarea', { maxLength: 300, rows: 2, placeholder: 'Comentário opcional (vira a primeira mensagem se der match)' });
  const btn = h('button', { type: 'submit' }, 'Enviar curtida');
  const dlg = h('dialog', h('form', { method: 'dialog' },
    h('h2', `Curtir ${tipo === 'perfil' ? 'o perfil' : tipo === 'foto' ? 'esta foto' : 'esta resposta'} de ${pessoa.nome}`), comment,
    h('div.acoes', h('button.secundario', { type: 'button', onclick: () => dlg.close() }, 'Cancelar'), btn)));
  btn.onclick = busy(btn, async () => {
    const r = await api.post('/curtir', { para: pessoa.id, tipo, ref, comentario: comment.value || undefined });
    dlg.close();
    if (r.match) { toast(`Você e ${pessoa.nome} se curtiram!`); go(`conversa/${r.match}`); } else { toast('Curtida enviada.'); after(); }
  });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function hoje() {
  const d = await api.get('/hoje');
  if (d.pausado) return render(h('h1', 'Hoje'), h('section.card', h('p', 'Seu perfil está pausado. Você não aparece para ninguém e não recebe sugestões. Suas conversas continuam.'),
    h('button', { onclick: async () => { await api.post('/eu/pausar', { pausado: false }); route(); } }, 'Voltar a aparecer')));
  const header = h('header.topo', h('h1', 'Hoje'),
    h('p.pequeno', `Conversas ativas: ${d.conversas_ativas} de ${d.limite_conversas}. `, h('a', { href: '#/algoritmo' }, 'Como escolhemos')));
  if (!d.sugestoes.length) {
    return render(header, h('section.card.vazio', h('p', d.total_do_dia
      ? 'Você viu todas as sugestões de hoje. Amanhã tem mais. Que tal sair um pouco da tela?'
      : 'Ainda não há ninguém compatível perto de você. Isso melhora conforme mais pessoas da sua cidade entram. Você pode aumentar a distância ou a faixa de idade no perfil.')));
  }
  const p = d.sugestoes[0];
  const passBtn = h('button.secundario', 'Agora não');
  passBtn.onclick = busy(passBtn, async () => { await api.post('/agora-nao', { para: p.id }); route(); });
  render(header,
    h('p.contador', `${d.total_do_dia - d.sugestoes.length + 1} de ${d.total_do_dia}`),
    h('details.porque', { open: true }, h('summary', 'Por que você está vendo esta pessoa?'),
      h('ul', p.por_que.map((r) => h('li', r.texto)))),
    profileView(p, { onLike: (tipo, ref) => likeDialog(p, tipo, ref, route) }),
    h('div.acoes.fixas', passBtn, h('button', { onclick: () => likeDialog(p, 'perfil', null, route) }, 'Curtir perfil')),
    h('div.seguranca', h('button.link', { onclick: () => denunciar(p) }, 'Denunciar ou bloquear')));
}

async function curtidas() {
  const list = await api.get('/curtidas');
  render(h('h1', 'Curtidas'),
    h('p.pequeno', 'Quem curtiu você aparece aqui para todo mundo, de graça.'),
    list.length === 0 ? h('section.card.vazio', h('p', 'Ninguém novo por enquanto.'))
      : list.map((p) => {
        const passBtn = h('button.secundario', 'Agora não');
        passBtn.onclick = busy(passBtn, async () => { await api.post('/agora-nao', { para: p.id }); route(); });
        return h('section.card',
          h('p.destaque', `${p.nome} curtiu ${p.curtiu.tipo === 'foto' ? 'uma foto sua' : p.curtiu.tipo === 'resposta' ? 'uma resposta sua' : 'seu perfil'}`),
          p.curtiu.comentario && h('blockquote', p.curtiu.comentario),
          h('details', h('summary', 'Ver perfil'), profileView(p)),
          h('div.acoes', passBtn, h('button', { onclick: () => likeDialog(p, 'perfil', null, route) }, 'Curtir de volta')),
          h('button.link', { onclick: () => denunciar(p) }, 'Denunciar ou bloquear'));
      }));
}

async function conversas() {
  const d = await api.get('/conversas');
  render(h('h1', 'Conversas'),
    h('p.pequeno', `${d.ativas} de ${d.limite} conversas ativas. Menos conversas, mais atenção para cada uma.`),
    d.conversas.length === 0 ? h('section.card.vazio', h('p', 'Quando duas pessoas se curtem, a conversa aparece aqui.'))
      : h('ul.lista', d.conversas.map((c) => h('li', h('a', { href: `#/conversa/${c.id}` },
        c.pessoa.fotos[0] ? h('img.avatar', { src: c.pessoa.fotos[0].url, alt: '' }) : h('span.avatar'),
        h('span', h('strong', c.pessoa.nome),
          h('span.pequeno', c.encerrada ? 'Conversa encerrada' : c.ultima ? `${c.ultima.minha ? 'Você: ' : ''}${c.ultima.texto}` : 'Diga oi!')))))));
}

let messagesEl = null;
function messageNode(m) {
  return h('li', { class: m.minha ? 'minha' : 'dela' }, h('p', m.texto),
    m.alertas.map((a) => h('p.alerta', { role: 'note' }, '⚠ ', a.texto)));
}
function appendMessage(m) {
  if (!messagesEl) return;
  messagesEl.append(messageNode(m));
  messagesEl.lastChild.scrollIntoView({ block: 'end' });
}

async function conversa(id) {
  const c = await api.get(`/conversas/${id}/mensagens`);
  const p = c.pessoa;
  messagesEl = h('ul.mensagens', c.mensagens.map(messageNode));
  const header = h('header.topo', h('a', { href: '#/conversas', 'aria-label': 'Voltar' }, '←'), h('h1', p?.nome || 'Conversa'));
  if (c.encerrada) {
    return render(header, h('section.card', h('p', `${p?.nome || 'A pessoa'} encerrou a conversa.`),
      c.mensagem_de_despedida && h('blockquote', c.mensagem_de_despedida)));
  }
  const input = h('textarea', { rows: 1, maxLength: 2000, placeholder: 'Mensagem', required: true });
  const send = h('button', { type: 'submit' }, 'Enviar');
  const form = h('form.enviar', input, send);
  form.onsubmit = busy(send, async () => {
    const t = input.value.trim(); if (!t) return;
    const m = await api.post(`/conversas/${id}/mensagens`, { texto: t });
    input.value = '';
    appendMessage(m);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  render(header,
    h('details.card', h('summary', `Ver perfil de ${p.nome}`), profileView(p)),
    h('a.botao.secundario.encontro', { href: `#/encontro/${id}` }, '📍 Plano de encontro'),
    h('p.dica', 'Dica: combine o primeiro encontro em lugar público e use o plano de encontro para contar para alguém de confiança aonde vai.'),
    messagesEl, form,
    h('div.acoes.pequenas',
      h('button.link', { onclick: () => encerrar(id, p) }, 'Encerrar conversa'),
      h('button.link.perigo', { onclick: () => denunciar(p, c.mensagens) }, 'Denunciar ou bloquear')));
  messagesEl.lastChild?.scrollIntoView({ block: 'end' });
}

async function encerrar(id, p) {
  const d = await api.get('/conversas');
  const sel = h('select', h('option', { value: '' }, 'Sem mensagem'), d.despedidas_prontas.map((t) => h('option', { value: t }, t)));
  const btn = h('button.perigo', { type: 'button' }, 'Encerrar');
  const dlg = h('dialog', h('form', { method: 'dialog' }, h('h2', `Encerrar conversa com ${p.nome}?`),
    h('p.pequeno', 'A conversa é apagada para os dois lados e libera espaço para uma nova. Você pode deixar uma despedida gentil.'),
    h('label', 'Mensagem de despedida', sel),
    h('div.acoes', h('button.secundario', { type: 'button', onclick: () => dlg.close() }, 'Cancelar'), btn)));
  btn.onclick = busy(btn, async () => { await api.post(`/conversas/${id}/encerrar`, { mensagem: sel.value || undefined }); dlg.close(); go('conversas'); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function denunciar(p, mensagens = []) {
  const motivos = await api.get('/denuncia/motivos');
  const sel = h('select', { required: true }, h('option', { value: '' }, 'Escolha o motivo'), Object.entries(motivos).map(([k, v]) => h('option', { value: k }, v)));
  const det = h('textarea', { rows: 3, maxLength: 2000, placeholder: 'O que aconteceu? (opcional)' });
  // Trecho da conversa: as últimas 30 mensagens vêm marcadas; desmarque o que não quer enviar.
  const recentes = mensagens.slice(-30);
  const marcas = recentes.map((m) => h('input', { type: 'checkbox', checked: true, value: m.id }));
  const trecho = recentes.length > 0 && h('details', h('summary', 'Mensagens anexadas (', h('span.n', recentes.length), ')'),
    h('p.pequeno', 'Elas viram prova: ficam guardadas mesmo se a conversa for apagada. Desmarque o que não tem a ver.'),
    h('ul.trecho', recentes.map((m, i) => h('li', { class: m.minha ? 'minha' : 'dela' }, h('label.inline', marcas[i], ' ', m.minha ? 'Você: ' : `${p.nome}: `, m.texto)))));
  if (trecho) trecho.addEventListener('change', () => { trecho.querySelector('.n').textContent = marcas.filter((c) => c.checked).length; });
  const bloquear = h('input', { type: 'checkbox', checked: true });
  const sendBtn = h('button.perigo', { type: 'button' }, 'Enviar denúncia');
  const blockBtn = h('button.secundario', { type: 'button' }, 'Só bloquear');
  const dlg = h('dialog', h('form', { method: 'dialog' }, h('h2', `Denunciar ${p.nome}`),
    h('label', 'Motivo', sel), h('label', 'Detalhes', det),
    trecho,
    h('label.inline', bloquear, ' Bloquear também'),
    h('p.pequeno', 'A moderação responde em até 24 horas (ameaças e menores de idade, em até 2). A pessoa não fica sabendo quem denunciou.'),
    h('div.acoes', blockBtn, sendBtn),
    h('button.link', { type: 'button', onclick: () => dlg.close() }, 'Cancelar')));
  sendBtn.onclick = busy(sendBtn, async () => {
    if (!sel.value) throw new Error('Escolha um motivo.');
    const ids = marcas.filter((c) => c.checked).map((c) => c.value);
    const r = await api.post('/denunciar', { usuario: p.id, motivo: sel.value, detalhes: det.value || undefined, anexar_mensagens: ids.length > 0, mensagens: ids, bloquear: bloquear.checked });
    dlg.close(); toast(`Denúncia enviada. ${r.prazo}`); go('hoje');
  });
  blockBtn.onclick = busy(blockBtn, async () => { await api.post('/bloquear', { usuario: p.id }); dlg.close(); toast(`${p.nome} foi bloqueado(a).`); go('hoje'); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function conta() {
  await ensureMe(true);
  if (me.status === 'suspended') return suspensa();
  const pausado = me.status === 'paused';
  const pauseBtn = h('button.secundario', pausado ? 'Voltar a aparecer' : 'Pausar meu perfil');
  pauseBtn.onclick = busy(pauseBtn, async () => { await api.post('/eu/pausar', { pausado: !pausado }); toast(pausado ? 'Você voltou a aparecer.' : 'Perfil pausado.'); route(); });
  const discreto = h('input', { type: 'checkbox', checked: me.discreto });
  discreto.onchange = async () => {
    try { await api.put('/eu/perfil', { discreto: discreto.checked }); toast(discreto.checked ? 'Modo discreto ligado.' : 'Modo discreto desligado.'); } catch (e) { toast(e.message); }
  };
  const apagarBtn = apagarContaBtn();
  const sairBtn = h('button.secundario', 'Sair');
  sairBtn.onclick = busy(sairBtn, async () => { await api.post('/sair'); me = null; stopLive?.(); stopLive = null; go('entrar'); });

  const [inst, tel, mod] = await Promise.all([api.get('/instancia').catch(() => null), api.get('/eu/telefone').catch(() => null),
    api.get('/moderacao/eu').catch(() => null)]);
  render(h('h1', 'Conta'),
    h('section.card', h('h2', me.nome), h('p.pequeno', me.email), h('a.botao', { href: '#/perfil' }, 'Editar perfil')),
    h('section.card', h('h2', 'Privacidade'),
      h('label.inline', discreto, ' Modo discreto: só aparecer para quem eu curti'),
      h('p.pequeno', pausado ? 'Seu perfil está pausado.' : 'Pausar esconde seu perfil sem perder as conversas.'), pauseBtn),
    h('section.card', h('h2', 'Seus dados'),
      h('a.botao.secundario', { href: '/api/eu/exportar', download: 'meus-dados-laco.json' }, 'Baixar todos os meus dados'),
      h('p.pequeno', me.consentimento.dados_sensiveis_em
        ? `Você autorizou o uso de gênero, interesse e intenção em ${new Date(me.consentimento.dados_sensiveis_em).toLocaleDateString('pt-BR')}.`
        : 'Você não autorizou o uso de gênero, interesse e intenção, então não aparece nas sugestões.'),
      me.consentimento.dados_sensiveis_em ? retirarBtn() : h('a.botao', { href: '#/consentimento' }, 'Autorizar'),
      h('p', h('a', { href: '/privacidade.html' }, 'Política de privacidade'), ' · ', h('a', { href: '/termos.html' }, 'Termos de uso'),
        ' · ', h('a', { href: '#/algoritmo' }, 'Como as sugestões são escolhidas'))),
    tel?.disponivel && telefoneCard(tel),
    inst?.apoio && apoioCard(inst.apoio),
    me.admin && h('section.card', h('h2', 'Moderação'), h('a.botao', { href: '#/moderacao' }, 'Abrir fila de denúncias'),
      h('a.botao.secundario', { href: '#/verificacoes' }, 'Verificações de idade')),
    mod && moderarCard(mod),
    h('div.acoes', sairBtn, apagarBtn));
}

// Moderação comunitária: candidatura para quem ainda não modera, atalho para quem já modera.
function moderarCard(mod) {
  if (mod.nivel > 0) {
    return h('section.card', h('h2', 'Moderação comunitária'), h('p.pequeno', `Seu nível: ${mod.nivel_nome}.`),
      h('a.botao.secundario', { href: '#/moderar' }, 'Abrir painel de moderação'));
  }
  const intro = h('p.pequeno', 'Moderadores da comunidade ajudam a decidir denúncias e fotos. Cada caso é visto por duas pessoas que não sabem o voto uma da outra. '
    + 'Há limite de tempo por dia, e por enquanto é trabalho voluntário.');
  if (!mod.pode_se_candidatar) {
    return h('section.card', h('h2', 'Moderação comunitária'), intro,
      mod.candidatura?.status === 'recusada' && mod.candidatura.motivo && h('p.pequeno', 'Última candidatura recusada: ', mod.candidatura.motivo),
      h('p', mod.motivo));
  }
  const motivo = h('textarea', { rows: 3, maxLength: 2000, placeholder: 'Por que você quer moderar?', 'aria-label': 'Por que você quer moderar?' });
  const disp = h('input', { maxLength: 300, placeholder: 'Disponibilidade, por exemplo: 2 horas por semana', 'aria-label': 'Disponibilidade' });
  const aceito = h('input', { type: 'checkbox' });
  const enviar = h('button', 'Enviar candidatura');
  enviar.onclick = busy(enviar, async () => {
    const r = await api.post('/moderacao/candidatura', { motivacao: motivo.value, disponibilidade: disp.value, aceito_codigo: aceito.checked });
    toast(r.mensagem); route();
  });
  return h('section.card', h('h2', 'Quero moderar'), intro,
    mod.candidatura?.status === 'recusada' && mod.candidatura.motivo && h('p.pequeno', 'Última candidatura recusada: ', mod.candidatura.motivo),
    h('details', h('summary', 'Código de conduta'), h('ul', mod.codigo_de_conduta.map((t) => h('li', t)))),
    motivo, disp, h('label.inline', aceito, ' Li e aceito o código de conduta'), enviar);
}

// Telefone confirmado por SMS: opcional, só vira um selo no perfil. Nunca serve para entrar.
function telefoneCard(tel) {
  if (tel.confirmado_em) {
    const tirar = h('button.link', 'Remover telefone');
    tirar.onclick = busy(tirar, async () => { await api.del('/eu/telefone'); toast('Telefone removido.'); route(); });
    return h('section.card', h('h2', 'Telefone confirmado ✓'),
      h('p.pequeno', 'Seu perfil mostra o selo "telefone confirmado". Ninguém vê o número, e nós guardamos só um código derivado dele.'), tirar);
  }
  const numero = h('input', { type: 'tel', inputMode: 'tel', autocomplete: 'tel-national', placeholder: '(11) 91234-5678', 'aria-label': 'Celular com DDD' });
  const codigo = h('input', { inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 6, placeholder: 'Código de 6 dígitos', 'aria-label': 'Código recebido por SMS', hidden: true });
  const enviar = h('button.secundario', { type: 'button' }, 'Enviar código por SMS');
  const confirmar = h('button', { type: 'button', hidden: true }, 'Confirmar');
  enviar.onclick = busy(enviar, async () => {
    await api.post('/eu/telefone/codigo', { telefone: numero.value });
    codigo.hidden = false; confirmar.hidden = false; codigo.focus(); toast('Código enviado.');
  });
  confirmar.onclick = busy(confirmar, async () => { await api.post('/eu/telefone/verificar', { codigo: codigo.value }); toast('Telefone confirmado.'); route(); });
  return h('section.card', h('h2', 'Confirmar telefone (opcional)'),
    h('p.pequeno', 'Ganha o selo "telefone confirmado" no perfil, o que ajuda os outros a confiar que você é uma pessoa real. O telefone nunca serve para entrar, ninguém vê o número e você pode remover quando quiser.'),
    numero, enviar, codigo, confirmar);
}

// Apoio voluntário: só a chave e o código do Pix. O app não fica sabendo quem pagou.
function apoioCard(apoio) {
  const copiar = (texto, msg) => async () => {
    try { await navigator.clipboard.writeText(texto); toast(msg); } catch { toast('Não consegui copiar. Selecione o texto e copie.'); }
  };
  return h('section.card', h('h2', 'Apoiar este Laço'),
    h('p', 'O app não tem anúncios nem plano pago. Se quiser ajudar a pagar o servidor, mande um Pix do valor que quiser.'),
    h('p.pequeno', apoio.regra),
    apoio.pix.recebedor && h('p.pequeno', 'Recebedor: ', apoio.pix.recebedor),
    h('p', h('strong', 'Chave: '), h('code', apoio.pix.chave)),
    h('div.acoes',
      h('button.secundario', { type: 'button', onclick: copiar(apoio.pix.chave, 'Chave Pix copiada.') }, 'Copiar chave'),
      h('button', { type: 'button', onclick: copiar(apoio.pix.copia_e_cola, 'Código copiado. Cole no app do seu banco, em Pix copia e cola.') }, 'Copiar Pix copia e cola')));
}

function retirarBtn() {
  const b = h('button.link.perigo', 'Retirar autorização de dados sensíveis');
  b.onclick = busy(b, async () => {
    if (!window.confirm('Seu gênero continua no perfil, mas o interesse e a intenção são apagados e você sai das sugestões. As conversas ficam guardadas, mas só abrem de novo quando você autorizar outra vez. Retirar?')) return;
    await api.post('/eu/consentimento', { dados_sensiveis: false });
    toast('Autorização retirada.');
    route();
  });
  return b;
}

function apagarContaBtn() {
  const b = h('button.perigo', 'Apagar minha conta');
  b.onclick = busy(b, async () => {
    const t = window.prompt('Isso apaga tudo: perfil, fotos, curtidas e conversas. Não dá para desfazer. Digite APAGAR para confirmar.');
    if (t !== 'APAGAR') return;
    await api.del('/eu', { confirmar: 'APAGAR' });
    me = null; stopLive?.(); stopLive = null; go('entrar');
  });
  return b;
}

function suspensa() {
  document.getElementById('nav').hidden = true;
  const txt = h('textarea', { rows: 4, maxLength: 2000, placeholder: 'Explique por que a decisão deveria ser revista' });
  const btn = h('button', 'Enviar recurso');
  btn.onclick = busy(btn, async () => { const r = await api.post('/eu/recurso', { texto: txt.value }); toast(r.prazo); await ensureMe(true); suspensa(); });
  render(h('h1', 'Conta suspensa'),
    h('section.card', h('h2', 'Motivo'), h('p', me.motivo_suspensao || 'Não informado.')),
    me.recurso_enviado ? h('section.card', h('p', 'Seu recurso foi enviado. Outra pessoa da moderação analisa em até 7 dias.'))
      : h('section.card', h('h2', 'Recorrer'), txt, btn),
    h('section.card', h('p.pequeno', 'Você continua podendo baixar seus dados ou apagar a conta.'),
      h('a.botao.secundario', { href: '/api/eu/exportar', download: 'meus-dados-laco.json' }, 'Baixar meus dados'),
      apagarContaBtn()));
}

async function algoritmo() {
  const [a, n] = await Promise.all([api.get('/instancia/algoritmo'), api.get('/instancia/numeros')]);
  const num = (v, suf = '', base = 'respostas') => (v == null ? `menos de ${n.minimo_para_mostrar}${suf ? ` ${base}` : ''}` : `${v}${suf}`);
  const u = n.ultimos_30_dias;
  const nomes = { compatibilidade: 'Respostas em comum', intencao: 'Mesma intenção', distancia: 'Distância', interesse_mutuo: 'A pessoa já curtiu você', justica: 'Justiça de exposição' };
  render(h('header.topo', h('a', { href: me ? '#/hoje' : '#/entrar', 'aria-label': 'Voltar' }, '←'), h('h1', 'Como escolhemos')),
    h('section.card', h('p', 'O código do algoritmo é aberto. Estes são os pesos que esta instância usa agora (versão ', a.versao, ').'),
      h('ul.pesos', Object.entries(a.pesos).map(([k, v]) => h('li', h('span', nomes[k] || k), h('span.barra', { style: `--v:${v}` }), h('strong', `${Math.round(v * 100)}%`))))),
    h('section.card', h('h2', 'As etapas'), h('ol', a.etapas.map((e) => h('li', e)))),
    h('section.card', h('h2', 'O que nunca é usado'), h('ul', a.nunca_usa.map((e) => h('li', e)))),
    h('section.card', h('h2', 'Limites'), h('ul',
      h('li', `Até ${a.limites.sugestoes_por_dia} sugestões por dia`),
      h('li', `Até ${a.limites.conversas_ativas_max} conversas ativas ao mesmo tempo`),
      h('li', `Cada perfil aparece no máximo ${a.limites.teto_exposicao_dia} vezes por dia, somando todo mundo`))),
    h('section.card', h('h2', 'Números desta instância'),
      h('p.pequeno', 'Medimos se o app ajuda, não quanto tempo você passa nele. Só contagens do servidor inteiro; números pequenos ficam escondidos para não apontar ninguém.'),
      h('div.ficha', h('dl',
        h('dt', 'Pessoas ativas na semana'), h('dd', num(n.pessoas_ativas_7_dias)),
        h('dt', 'Conversas iniciadas (30 dias)'), h('dd', num(u.conversas_iniciadas)),
        h('dt', 'Conversas encerradas (30 dias)'), h('dd', num(u.conversas_encerradas)),
        h('dt', 'Encontros que aconteceram'), h('dd', num(u.encontros_que_aconteceram_pct, '%')),
        h('dt', 'Se sentiram seguros no encontro'), h('dd', num(u.se_sentiram_seguros_pct, '%')),
        h('dt', 'Denúncias decididas no prazo'), h('dd', num(u.denuncias_no_prazo_pct, '%', 'decisões')),
        h('dt', 'Mediana até a decisão'), h('dd', u.horas_ate_decisao_mediana == null ? num(null) : `${u.horas_ate_decisao_mediana} h`),
        h('dt', 'Denúncias na fila agora'), h('dd', String(n.denuncias_na_fila)))),
      h('h3', 'O que não medimos'), h('ul', n.o_que_nao_medimos.map((t) => h('li', t)))),
    h('section.card', h('h2', 'Contas da instância'), h('p.pequeno', 'Quanto entrou, quanto custou e para onde foi.'),
      h('a.botao.secundario', { href: '#/contas' }, 'Ver as contas')));
}

const reais = (c) => (c == null ? '-' : (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));

// Painel público das contas e do pote de moderação: aberto sem login.
async function contas(mes) {
  const p = await api.get(`/instancia/pote${mes ? `?mes=${mes}` : ''}`);
  const [y, m] = p.mes.split('-').map(Number);
  const outro = (d) => { const x = new Date(Date.UTC(y, m - 1 + d, 1)); return x.toISOString().slice(0, 7); };
  const nomeMes = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  render(h('header.topo', h('a', { href: '#/algoritmo', 'aria-label': 'Voltar' }, '←'), h('h1', 'Contas da instância')),
    h('div.acoes', h('a.botao.secundario', { href: `#/contas/${outro(-1)}` }, '← Mês anterior'), h('strong', nomeMes),
      h('a.botao.secundario', { href: `#/contas/${outro(1)}` }, 'Próximo mês →')),
    h('section.card', h('div.ficha', h('dl',
      h('dt', 'Entrou'), h('dd', reais(p.receita_centavos)),
      h('dt', 'Custou'), h('dd', reais(p.custos_centavos)),
      h('dt', 'Fundo de reserva'), h('dd', reais(p.reserva_centavos)),
      p.pote_centavos != null && [h('dt', `Pote de moderação (${Math.round(p.fatia * 100)}% do que sobra)`), h('dd', reais(p.pote_centavos))]))),
    p.por_categoria.length > 0 && h('section.card', h('h2', 'Por categoria'),
      h('ul', p.por_categoria.map((c) => h('li', `${c.tipo === 'custo' ? 'Custo' : 'Receita'}: ${c.categoria}, ${reais(c.total_centavos)}`)))),
    p.faixas && h('section.card', h('h2', 'Como o pote seria dividido'),
      h('p.pequeno', `${p.moderadores_com_parte} pessoa(s) da moderação. Ninguém leva mais de ${Math.round(p.teto * 100)}% do pote; o que passa disso volta para a reserva.`),
      h('ul', p.faixas.map((f) => h('li', `${f.faixa}: ${f.pessoas} pessoa(s)`)))),
    h('section.card', h('h2', 'Moderação neste mês'),
      h('p', `${p.casos.decididos_pela_comunidade} caso(s) decididos pela dupla checagem, ${p.casos.foram_para_desempate} com desempate.`),
      h('p.pequeno', p.aviso)));
}

const ACOES_REGISTRO = {
  sinalizacao_automatica: 'Sinalização automática', denuncia_arquivar: 'Arquivou denúncia', denuncia_suspender: 'Suspendeu conta',
  denuncia_remover_foto: 'Removeu foto', recurso_aceitar: 'Aceitou recurso', recurso_negar: 'Negou recurso',
  moderador_aprovado: 'Aprovou moderador', moderador_recusado: 'Recusou candidatura', moderador_apoiado: 'Apoiou candidatura',
  moderador_nivel: 'Mudou nível de moderador', moderador_removido: 'Removeu moderador', termo_confidencialidade: 'Assinou termo de confidencialidade',
  gabarito_criado: 'Criou caso de gabarito', gabarito_retirado: 'Retirou caso de gabarito',
  conta_lancada: 'Lançou conta', conta_apagada: 'Apagou lançamento',
};

async function moderacao(status = 'aberta') {
  if (status === 'registro') return moderacaoRegistro();
  const [fila, recursos] = await Promise.all([api.get(`/moderacao/denuncias?status=${status}`), api.get('/moderacao/recursos')]);
  const decide = (url, acao, label, cls) => {
    const b = h(`button.${cls}`, label);
    b.onclick = busy(b, async () => {
      const motivo = window.prompt('Motivo da decisão (fica no registro e a pessoa pode ler):');
      if (!motivo) return;
      await api.post(url, { acao, motivo }); toast('Decisão registrada.'); moderacao(status);
    });
    return b;
  };
  const prazo = (r) => {
    const min = Math.round((new Date(r.prazo) - Date.now()) / 60000);
    if (r.atrasada) return `atrasada há ${Math.abs(min) >= 120 ? `${Math.round(-min / 60)} h` : `${-min} min`}`;
    return `prazo em ${min >= 120 ? `${Math.round(min / 60)} h` : `${min} min`}`;
  };
  const abertas = status === 'aberta' ? fila : [];
  render(h('header.topo', h('a', { href: '#/conta', 'aria-label': 'Voltar' }, '←'), h('h1', 'Moderação')),
    h('div.abas', Object.entries({ aberta: 'Fila', arquivada: 'Arquivadas', conteudo_removido: 'Foto removida', suspensao: 'Com suspensão', registro: 'Registro' })
      .map(([s, label]) => h('button', { class: s === status ? 'ativo' : 'secundario', onclick: () => moderacao(s) }, label))),
    abertas.length > 0 && h('p.pequeno', `${abertas.length} na fila · ${abertas.filter((r) => r.prioridade === 1).length} urgente(s) · `,
      h('strong', `${abertas.filter((r) => r.atrasada).length} atrasada(s)`)),
    fila.length === 0 && h('p.pequeno', 'Nada aqui.'),
    fila.map((r) => h('section.card', { class: r.prioridade === 1 || r.atrasada ? 'prioridade' : '' },
      h('h2', r.motivo, h(`span.etiqueta.p${r.prioridade}`, r.prioridade_nome), r.origem === 'automatica' && h('span.etiqueta.auto', 'Automática')),
      h('p.pequeno', `${new Date(r.criada_em).toLocaleString('pt-BR')} · ${r.quem_denunciou || 'conta apagada'} · denunciado: ${r.denunciado.nome || '(conta apagada)'} · ${r.denunciado.denuncias_contra} denúncia(s) no total`,
        r.status === 'aberta' && h('strong', ` · ${prazo(r)}`)),
      r.detalhes && h('blockquote', r.detalhes),
      // borrada até clicar: protege quem modera de ver nudez sem querer
      r.foto && h('figure.foto.moderar', h('button.ver-foto', { type: 'button', 'aria-label': 'Mostrar ou borrar a foto sinalizada', onclick: (e) => e.currentTarget.firstChild.classList.toggle('borrada') },
        h('img.borrada', { src: r.foto.url, alt: 'Foto sinalizada' })),
        r.foto.nudez != null && h('figcaption.pequeno', `Nudez: ${Math.round(r.foto.nudez * 100)}%${r.foto.em_analise ? ' · escondida' : ''}`)),
      r.evidencias.length > 0 && h('details', { open: r.status === 'aberta' }, h('summary', `${r.evidencias.length} mensagens anexadas`),
        h('ul.mensagens', r.evidencias.map((e) => h('li', { class: e.de === 'denunciado' ? 'dela' : 'minha' }, h('p', e.texto),
          e.alertas?.length > 0 && h('p.pequeno', `alerta: ${e.alertas.join(', ')}`))))),
      r.decisao && h('p', h('strong', 'Decisão: '), r.decisao),
      r.status !== 'aberta' && r.status !== 'conteudo_removido' && !r.foto && h('button.link', { onclick: async () => {
        try { await api.post('/moderacao/gabarito', { denuncia: r.id }); toast('Virou caso de gabarito.'); } catch (e) { toast(e.message); }
      } }, 'Usar como gabarito'),
      r.status === 'aberta' && h('div.acoes',
        decide(`/moderacao/denuncias/${r.id}`, 'arquivar', r.foto?.em_analise ? 'Liberar foto' : 'Arquivar', 'secundario'),
        r.foto && decide(`/moderacao/denuncias/${r.id}`, 'remover_foto', 'Remover foto', 'perigo'),
        decide(`/moderacao/denuncias/${r.id}`, 'suspender', 'Suspender conta', 'perigo')))),
    status === 'aberta' && [h('h2', 'Recursos'),
      recursos.length === 0 && h('p.pequeno', 'Nenhum recurso pendente.'),
      recursos.map((u) => h('section.card', h('h2', u.nome || u.email), h('p.pequeno', 'Motivo da suspensão: ', u.motivo), h('blockquote', u.recurso),
        h('div.acoes', decide(`/moderacao/recursos/${u.id}`, 'negar', 'Manter suspensão', 'secundario'),
          decide(`/moderacao/recursos/${u.id}`, 'aceitar', 'Reativar conta', ''))))]);
}

async function moderacaoRegistro() {
  const reg = await api.get('/moderacao/registro');
  render(h('header.topo', h('a', { href: '#/moderacao', 'aria-label': 'Voltar' }, '←'), h('h1', 'Registro de decisões')),
    h('p.pequeno', 'Tudo o que a moderação e a detecção automática decidiram. Nada aqui é apagado ou editado.'),
    reg.length === 0 && h('p.pequeno', 'Nenhuma decisão ainda.'),
    h('ul.registro', reg.map((l) => h('li.card',
      h('p', h('strong', ACOES_REGISTRO[l.acao] || l.acao), ` · ${l.pessoa?.nome || '(conta apagada)'}`),
      h('p.pequeno', `${new Date(l.em).toLocaleString('pt-BR')} · por ${l.quem}${l.dados?.no_prazo === false ? ' · fora do prazo' : ''}`),
      l.motivo && h('blockquote', l.motivo)))));
}

// ---------- moderação comunitária ----------
const CAMINHOS = { indicacao: 'indicação', entrevista: 'entrevista' };

async function moderar(sub) {
  if (sub === 'caso') return moderarCaso();
  const eu = await api.get('/moderacao/eu');
  if (eu.nivel === 0) return go('conta');
  const [cands, mods] = await Promise.all([
    eu.nivel >= 2 ? api.get('/moderacao/candidaturas') : [],
    eu.gestor ? api.get('/moderacao/moderadores') : [],
  ]);
  const acao = (url, body, msg, method = 'post') => async () => {
    try { const r = await api[method](url, body()); toast(r.status === 'pendente' ? `Apoio registrado. Falta ${r.faltam}.` : msg); moderar(); } catch (e) { toast(e.message); }
  };
  const assinar = h('button.secundario', 'Li e assino o termo');
  assinar.onclick = busy(assinar, async () => { await api.post('/moderacao/termo', { aceito: true }); toast('Termo assinado.'); moderar(); });
  render(h('header.topo', h('a', { href: '#/conta', 'aria-label': 'Voltar' }, '←'), h('h1', 'Painel de moderação')),
    h('section.card', h('h2', eu.gestor ? 'Gestor da instância' : `Nível: ${eu.nivel_nome}`),
      eu.estatisticas && h('p.pequeno', `${eu.estatisticas.volume} decisões · precisão ${eu.estatisticas.precisao == null ? 'ainda sem medida' : `${Math.round(eu.estatisticas.precisao * 100)}%`}`),
      h('p.pequeno', 'Cada caso é visto por duas pessoas sorteadas, que não sabem o voto uma da outra. Alguns casos já foram decididos e servem para medir a precisão.'),
      eu.uso && h('p.pequeno', `Hoje: ${eu.uso.hoje_min} de ${eu.uso.limites.dayMinutes} min · ${eu.uso.hoje_casos} de ${eu.uso.limites.dayCases} casos. `
        + `Semana: ${Math.round(eu.uso.semana_min / 6) / 10} de ${eu.uso.limites.weekMinutes / 60} h em ${eu.uso.dias_semana} de ${eu.uso.limites.weekDays} dias.`),
      eu.pote && h('p.pequeno', `Pote de ${eu.pote.mes} (simulação): ${reais(eu.pote.pote_centavos)}. Sua parte prevista: ${reais(eu.pote.parte_prevista_centavos)}`
        + `${eu.pote.precisao_provisoria ? ' (precisão ainda provisória)' : ''}. Por enquanto a moderação é voluntária e ninguém é pago.`),
      eu.pausado ? h('p', 'Sua moderação está pausada.') : h('a.botao', { href: '#/moderar/caso' }, eu.treinado ? 'Pegar próximo caso' : 'Começar o treino'),
      pausaBtn(eu.pausado)),
    !eu.termo_assinado_em && !eu.gestor && h('section.card', h('h2', 'Termo de confidencialidade'), h('p.pequeno', eu.termo),
      h('p.pequeno', 'Obrigatório para o nível de confiança máxima (documentos e recursos).'), assinar),
    eu.nivel >= 2 && [h('h2', 'Candidaturas'),
      cands.length === 0 && h('p.pequeno', 'Nenhuma candidatura pendente.'),
      cands.map((c) => h('section.card', h('h2', c.nome),
        h('p.pequeno', `${c.cidade || 'cidade não informada'} · conta desde ${new Date(c.conta_desde).toLocaleDateString('pt-BR')} · ${c.disponibilidade}`),
        h('blockquote', c.motivacao),
        c.apoios.length > 0 && h('p.pequeno', `Apoios: ${c.apoios.map((a) => CAMINHOS[a.caminho] + (a.meu ? ' (seu)' : '')).join(', ')}`),
        h('div.acoes',
          h('button.secundario', { onclick: acao(`/moderacao/candidaturas/${c.id}`, () => ({ acao: 'apoiar', caminho: 'indicacao' }), 'Aprovada.') }, 'Apoiar por indicação'),
          eu.nivel >= 3 && h('button.secundario', { onclick: acao(`/moderacao/candidaturas/${c.id}`, () => ({ acao: 'apoiar', caminho: 'entrevista' }), 'Aprovada.') }, 'Fiz a entrevista'),
          eu.gestor && h('button.perigo', { onclick: acao(`/moderacao/candidaturas/${c.id}`, () => ({ acao: 'recusar', motivo: window.prompt('Motivo da recusa (a pessoa vai ler):') }), 'Recusada.') }, 'Recusar'),
          eu.gestor && h('button', { onclick: acao(`/moderacao/candidaturas/${c.id}`, () => ({ acao: 'aprovar' }), 'Aprovada.') }, 'Aprovar'))))],
    eu.gestor && await contasGestor(),
    eu.gestor && [h('h2', 'Moderadores'),
      mods.length === 0 && h('p.pequeno', 'Ninguém ainda.'),
      mods.map((m) => {
        const nivel = h('select', { 'aria-label': `Nível de ${m.nome}` }, [0, 1, 2, 3].map((n) => h('option', { value: n, selected: n === m.nivel }, ['Remover', 'Aprendiz', 'Moderador', 'Confiança máxima'][n])));
        const salvar = h('button.secundario', 'Salvar');
        salvar.onclick = busy(salvar, async () => {
          const motivo = window.prompt('Motivo da mudança (fica no registro):'); if (!motivo) return;
          const banir = nivel.value === '0' && window.confirm('Remover por má conduta? A pessoa não poderá se candidatar de novo.');
          await api.put(`/moderacao/moderadores/${m.id}`, { nivel: Number(nivel.value), motivo, banir }); toast('Nível atualizado.'); moderar();
        });
        return h('section.card', h('h2', m.nome || m.email), h('p.pequeno', `${m.nivel_nome} desde ${new Date(m.desde).toLocaleDateString('pt-BR')}${m.termo_assinado ? ' · termo assinado' : ''}`),
          h('div.acoes', nivel, salvar));
      })]);
}

// Gestor lança receitas e custos do mês. Tudo aparece no painel público.
async function contasGestor() {
  const c = await api.get('/moderacao/contas');
  const tipo = h('select', { 'aria-label': 'Tipo' }, h('option', { value: 'custo' }, 'Custo'), h('option', { value: 'receita' }, 'Receita'));
  const cat = h('select', { 'aria-label': 'Categoria' });
  const fillCat = () => cat.replaceChildren(...Object.entries(c.categorias[tipo.value]).map(([k, v]) => h('option', { value: k }, v)));
  tipo.onchange = fillCat; fillCat();
  const desc = h('input', { maxLength: 200, placeholder: 'Descrição (por exemplo, energia do servidor)', 'aria-label': 'Descrição' });
  const valor = h('input', { inputMode: 'decimal', placeholder: 'Valor em R$', 'aria-label': 'Valor em reais' });
  const add = h('button', 'Lançar');
  add.onclick = busy(add, async () => {
    await api.post('/moderacao/contas', { mes: c.mes, tipo: tipo.value, categoria: cat.value, descricao: desc.value, valor: valor.value });
    toast('Lançado.'); moderar();
  });
  return h('section.card', h('h2', `Contas de ${c.mes}`), h('p.pequeno', 'Tudo o que você lança aqui aparece no painel público, com categoria e valor.'),
    h('ul', c.lancamentos.map((e) => h('li', `${e.tipo === 'custo' ? '−' : '+'} ${reais(e.valor_centavos)} · ${c.categorias[e.tipo][e.categoria]} · ${e.descricao} `,
      h('button.link', { onclick: async () => { if (!window.confirm('Apagar este lançamento?')) return; await api.del(`/moderacao/contas/${e.id}`); moderar(); } }, 'apagar')))),
    h('div.linha', tipo, cat), desc, valor, add, h('p', h('a', { href: '#/contas' }, 'Ver o painel público')));
}

function pausaBtn(pausado) {
  const b = h('button.secundario', pausado ? 'Voltar a moderar' : 'Pausar a moderação');
  b.onclick = busy(b, async () => { await api.post('/moderacao/pausa', { pausado: !pausado }); toast(pausado ? 'Bem-vindo(a) de volta.' : 'Moderação pausada. Seu nível continua.'); moderar(); });
  return b;
}

// Um caso por vez, sorteado pelo servidor. O voto do par nunca aparece.
async function moderarCaso() {
  const voltar = h('header.topo', h('a', { href: '#/moderar', 'aria-label': 'Voltar' }, '←'), h('h1', 'Caso'));
  const { caso, mensagem, pausa_ate: ate } = await api.get('/moderacao/caso');
  if (!caso) {
    return render(voltar, h('section.card', h('p', mensagem),
      ate && h('p.pequeno', `A fila volta às ${new Date(ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`),
      h('a.botao.secundario', { href: '#/moderar' }, 'Voltar ao painel')));
  }
  const motivo = h('textarea', { rows: 3, maxLength: 1000, placeholder: 'Motivo da decisão (a pessoa vai ler)', 'aria-label': 'Motivo da decisão' });
  const votar = (voto, label, cls) => {
    const b = h(`button.${cls}`, label);
    b.onclick = busy(b, async () => {
      const r = await api.post(`/moderacao/caso/${caso.id}`, { voto, motivo: motivo.value });
      if (r.treino?.aprovado === true) toast('Treino concluído. Agora você recebe casos de verdade.');
      else if (r.treino?.aprovado === false) toast(`Você acertou ${r.treino.acertos} de ${r.treino.feitos}. O treino recomeça.`);
      else if (r.treino) toast(`Treino: ${r.treino.feitos} de ${r.treino.necessarios}.`);
      else toast(r.pausa_sugerida ? 'Voto registrado. Esse caso foi pesado: que tal uma pausa antes do próximo?' : 'Voto registrado.');
      if (r.pausa_sugerida) return moderar();
      moderarCaso();
    });
    return b;
  };
  render(voltar,
    caso.treino && h('p.pequeno', 'Treino: casos já decididos. Acerte pelo menos 90% para começar.'),
    h('section.card', h('h2', caso.motivo, h(`span.etiqueta.p${caso.prioridade}`, ['', 'Urgente', 'Alta', 'Normal'][caso.prioridade])),
      h('p.pequeno', `Vote até ${new Date(caso.prazo).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`),
      caso.detalhes && h('blockquote', caso.detalhes),
      caso.foto && h('figure.foto.moderar', h('button.ver-foto', { type: 'button', 'aria-label': 'Mostrar ou borrar a foto', onclick: (e) => e.currentTarget.firstChild.classList.toggle('borrada') },
        h('img.borrada', { src: caso.foto.url, alt: 'Foto do caso' }))),
      caso.evidencias.length > 0 && h('ul.mensagens', caso.evidencias.map((e) => h('li', { class: e.de === 'denunciado' ? 'dela' : 'minha' }, h('p', e.texto)))),
      motivo,
      h('div.acoes', votar('arquivar', 'Manter', 'secundario'), caso.foto && votar('remover_foto', 'Remover foto', 'perigo'), votar('suspender', 'Suspender conta', 'perigo')),
      h('div.acoes', votar('escalar', 'Não sei, escalar', 'link'), votar('impedido', 'Conheço a pessoa', 'link'))));
}

// ---------- verificação de idade (ECA Digital) ----------
async function verificacao() {
  const v = await api.get('/verificacao-idade');
  if (!v.exigida || v.verificada) { await ensureMe(true); return go('hoje'); }
  const voltar = h('header.topo', h('a', { href: '#/conta', 'aria-label': 'Conta' }, '←'), h('h1', 'Confirme sua idade'));
  if (v.status === 'pendente') {
    return render(voltar, h('section.card', h('h2', 'Recebemos, obrigado!'),
      h('p', `Uma pessoa da moderação vai conferir em até ${v.prazo_horas} horas. Assim que aprovar, o app libera sozinho.`),
      h('p.pequeno', 'As imagens ficam cifradas e são apagadas assim que a conferência termina.'),
      h('button.secundario', { onclick: route }, 'Ver se já foi aprovado')));
  }
  const envio = (tipo, titulo, dica, feito) => h('section.card', h('h2', feito ? `✓ ${titulo}` : titulo), h('p.pequeno', dica),
    h('label.botao' + (feito ? '.secundario' : ''), feito ? 'Enviar outra' : 'Escolher ou tirar foto',
      h('input', { type: 'file', accept: 'image/*', capture: tipo === 'selfie' ? 'user' : 'environment', hidden: true, onchange: async (e) => {
        const file = e.target.files[0]; if (!file) return;
        toast('Enviando…');
        try { await api.upload(`/verificacao-idade/${tipo}`, file); route(); } catch (err) { toast(err.message); }
      } })));
  render(voltar,
    h('section.card', h('p', 'A lei (ECA Digital) exige confirmar que todo mundo aqui é maior de 18 anos. Declarar a data de nascimento não basta.'),
      h('p.pequeno', 'Só a moderação vê as imagens, que ficam cifradas e são apagadas depois da conferência. Guardamos apenas o resultado e a data.')),
    v.motivo_recusa_anterior && h('section.card.prioridade', h('h2', 'A última tentativa foi recusada'), h('p', v.motivo_recusa_anterior)),
    envio('documento', '1. Documento com foto', 'RG, CIN, CNH ou passaporte. A data de nascimento e o rosto precisam estar legíveis.', v.documento_enviado),
    envio('selfie', '2. Selfie com o desafio', v.desafio, v.selfie_enviada));
}

async function verificacoes() {
  const fila = await api.get('/moderacao/verificacoes');
  const decidir = (v, body) => async () => {
    if (body.acao === 'aprovar' && !body.nascimento()) return toast('Digite a data de nascimento do documento.');
    const payload = body.acao === 'aprovar' ? { acao: 'aprovar', nascimento: body.nascimento() } : { acao: 'recusar', motivo: window.prompt('Motivo da recusa (a pessoa vai ler):') };
    if (payload.acao === 'recusar' && !payload.motivo) return;
    try { const r = await api.post(`/moderacao/verificacoes/${v.id}`, payload); toast(r.status === 'menor_de_idade' ? 'Menor de idade: conta suspensa.' : 'Decisão registrada.'); verificacoes(); } catch (e) { toast(e.message); }
  };
  render(h('header.topo', h('a', { href: '#/conta', 'aria-label': 'Voltar' }, '←'), h('h1', 'Verificações de idade')),
    h('p.pequeno', 'Confira: o rosto da selfie é o do documento, a selfie cumpre o desafio, e o documento parece original. Para aprovar, digite a data de nascimento que está NO DOCUMENTO.'),
    fila.length === 0 && h('p.pequeno', 'Nenhuma verificação pendente.'),
    fila.map((v) => {
      const nasc = h('input', { type: 'date' });
      const atrasada = new Date(v.prazo) < new Date();
      return h('section.card', { class: atrasada ? 'prioridade' : '' },
        h('h2', v.nome, atrasada && h('span.etiqueta', 'Prazo vencido')),
        h('p.pequeno', `Enviada ${new Date(v.enviada_em).toLocaleString('pt-BR')} · declarou nascer em ${new Date(v.nascimento_declarado).toLocaleDateString('pt-BR', { timeZone: 'UTC' })} · ${v.recusas_anteriores} recusa(s) antes`),
        h('p', h('strong', 'Desafio: '), v.desafio),
        h('div.linha', h('img', { src: `/api/moderacao/verificacoes/${v.id}/documento`, alt: 'Documento', style: 'max-width:48%' }),
          h('img', { src: `/api/moderacao/verificacoes/${v.id}/selfie`, alt: 'Selfie', style: 'max-width:48%' })),
        h('label', 'Data de nascimento no documento', nasc),
        h('div.acoes', h('button.secundario', { onclick: decidir(v, { acao: 'recusar' }) }, 'Recusar'),
          h('button', { onclick: decidir(v, { acao: 'aprovar', nascimento: () => nasc.value }) }, 'Aprovar')));
    }));
}

// ---------- plano de encontro ----------

const quando = (d) => new Date(d).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
// valor para <input type="datetime-local"> no fuso do aparelho
const paraInput = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
const STATUS_PLANO = { proposto: 'Esperando confirmação', confirmado: 'Confirmado', cancelado: 'Cancelado' };

async function encontro(id) {
  const d = await api.get(`/conversas/${id}/plano`);
  const header = h('header.topo', h('a', { href: `#/conversa/${id}`, 'aria-label': 'Voltar' }, '←'), h('h1', `Encontro com ${d.com}`));
  render(header,
    planoCard(id, d),
    d.outra_pessoa_compartilhou && h('p.dica', `${d.com} contou o plano para alguém de confiança. Você também pode.`),
    d.plano && d.plano.status !== 'cancelado' && !d.seguranca && contatoForm(id, d),
    d.seguranca && segurancaCard(d.seguranca),
    feedbackCard(id, d));
}

function planoCard(id, d) {
  const p = d.plano;
  const local = h('input', { value: p?.local || '', maxLength: 200, required: true, placeholder: 'Ex.: Café da praça, no centro' });
  const inicio = h('input', { type: 'datetime-local', required: true, value: p && p.status !== 'cancelado' ? paraInput(p.inicio) : '' });
  const salvar = h('button', { type: 'submit' }, p ? 'Propor mudança' : 'Propor plano');
  const form = h('form', { hidden: Boolean(p) && p.status !== 'cancelado' },
    h('label', 'Onde', local), h('label', 'Quando', inicio),
    h('p.pequeno', 'Prefira um lugar público e movimentado, e vá e volte por conta própria.'), salvar);
  form.onsubmit = busy(salvar, async () => {
    if (!inicio.value) throw new Error('Escolha o dia e o horário.');
    await api.put(`/conversas/${id}/plano`, { local: local.value, inicio: new Date(inicio.value).toISOString() });
    toast(`Plano enviado para ${d.com} confirmar.`); route();
  });
  if (d.conversa_encerrada && !p) return h('section.card', h('p', 'A conversa foi encerrada.'));
  const confirmar = p?.posso_confirmar && h('button', 'Confirmar');
  if (confirmar) confirmar.onclick = busy(confirmar, async () => { await api.post(`/conversas/${id}/plano/confirmar`); toast('Plano confirmado.'); route(); });
  const cancelar = p && p.status !== 'cancelado' && h('button.secundario', 'Cancelar plano');
  if (cancelar) cancelar.onclick = busy(cancelar, async () => {
    if (!window.confirm('Cancelar o plano? Se você compartilhou com alguém, o compartilhamento para também.')) return;
    await api.post(`/conversas/${id}/plano/cancelar`); route();
  });
  return h('section.card', h('h2', 'Onde e quando'),
    p && h('div',
      h('p', h('strong', p.local), h('br'), quando(p.inicio)),
      h('p.pequeno', STATUS_PLANO[p.status], p.status === 'proposto' && (p.proposto_por_mim ? ' (você propôs)' : ` (${d.com} propôs)`)),
      !d.conversa_encerrada && h('div.acoes', confirmar, p.status !== 'cancelado' && h('button.secundario', { onclick: () => { form.hidden = false; } }, 'Mudar'), cancelar)),
    !d.conversa_encerrada && form);
}

function contatoForm(id, d) {
  const nome = h('input', { maxLength: 60, required: true, placeholder: 'Ex.: Mãe, Júlia' });
  const email = h('input', { type: 'email', inputMode: 'email', placeholder: 'opcional, para receber o alerta por e-mail' });
  const volta = h('input', { type: 'datetime-local', required: true, value: paraInput(new Date(d.plano.inicio).getTime() + 3 * 3600e3) });
  const btn = h('button', { type: 'submit' }, 'Criar link para o contato');
  const form = h('form.card', h('h2', 'Contar para alguém de confiança'),
    h('p.pequeno', 'A pessoa recebe um link (não precisa ter conta) com o lugar, o horário e o nome de ', d.com,
      '. Uma hora depois do início perguntamos se está tudo bem, e no horário de volta se você chegou bem. Sem resposta em 30 minutos, o contato vê um alerta.'),
    h('label', 'Nome do contato', nome), h('label', 'E-mail do contato', email), h('label', 'Devo estar de volta até', volta),
    h('p.pequeno', 'O contato vê só isso: seu nome, o nome de ', d.com, ', o lugar e os horários. Tudo é apagado 7 dias depois.'), btn);
  form.onsubmit = busy(btn, async () => {
    const r = await api.post(`/conversas/${id}/seguranca`, {
      contato_nome: nome.value, contato_email: email.value || undefined, volta_ate: new Date(volta.value).toISOString(),
    });
    compartilharLink(r.link, d, nome.value);
  });
  return form;
}

function compartilharLink(link, d, contato) {
  const texto = `Vou a um encontro com ${d.plano ? `${d.com} em ${d.plano.local}, ${quando(d.plano.inicio)}` : d.com}. Se eu não responder no app, este link te avisa: ${link}`;
  const dlg = h('dialog', h('form', { method: 'dialog' }, h('h2', `Envie o link para ${contato}`),
    h('p.pequeno', 'Este link aparece só agora. Se perder, gere outro (o antigo para de funcionar).'),
    h('input', { value: link, readOnly: true, onclick: (e) => e.target.select() }),
    h('div.acoes',
      h('a.botao', { href: `https://wa.me/?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' }, 'Enviar pelo WhatsApp'),
      navigator.share && h('button.secundario', { type: 'button', onclick: () => navigator.share({ text: texto }).catch(() => {}) }, 'Outro app'),
      h('button.secundario', { type: 'button', onclick: () => navigator.clipboard?.writeText(link).then(() => toast('Link copiado.')) }, 'Copiar')),
    h('button.link', { type: 'button', onclick: () => dlg.close() }, 'Pronto')));
  dlg.addEventListener('close', () => { dlg.remove(); route(); });
  document.body.append(dlg);
  dlg.showModal();
}

function responder(s, estado) {
  return async () => {
    if (estado === 'ajuda' && !window.confirm(`Avisar ${s.contato} agora que você precisa de ajuda?`)) return;
    try {
      await api.post(`/seguranca/${s.id}/checkin`, { estado });
      toast(estado === 'ajuda' ? `Avisamos ${s.contato}. Se estiver em perigo, ligue 190.` : 'Obrigado por responder.');
      route();
    } catch (e) { toast(e.message); }
  };
}

function segurancaCard(s) {
  const situacao = s.chegou_em ? `Você confirmou que chegou bem (${quando(s.chegou_em)}).`
    : s.alerta_em ? `Avisamos ${s.contato} porque você ${s.alerta}.`
      : s.tudo_bem_em ? `Você disse que está tudo bem (${quando(s.tudo_bem_em)}).`
        : `${s.contato} acompanha pelo link. Responda quando perguntarmos.`;
  const novoLink = h('button.link', 'Gerar novo link');
  novoLink.onclick = busy(novoLink, async () => {
    const id = s.conversa;
    const r = await api.post(`/conversas/${id}/seguranca`, { contato_nome: s.contato, contato_email: s.contato_email || undefined, volta_ate: s.volta_ate });
    compartilharLink(r.link, r, s.contato);
  });
  return h('section.card', { class: s.alerta_em && !s.chegou_em ? 'prioridade' : '' },
    h('h2', `Compartilhado com ${s.contato}`),
    h('p.pequeno', `De volta até ${quando(s.volta_ate)}.`),
    h('p', situacao),
    !s.chegou_em && h('div.acoes',
      h('button.secundario', { onclick: responder(s, 'tudo_bem') }, 'Está tudo bem'),
      h('button', { onclick: responder(s, 'cheguei') }, 'Cheguei bem')),
    !s.chegou_em && h('button.perigo.largo', { onclick: responder(s, 'ajuda') }, 'Preciso de ajuda'),
    h('div.acoes.pequenas',
      s.conversa && !s.chegou_em && novoLink,
      h('button.link', { onclick: async () => {
        if (!window.confirm(`Parar de compartilhar com ${s.contato}? O link para de funcionar.`)) return;
        await api.del(`/seguranca/${s.id}`); route();
      } }, 'Parar de compartilhar')));
}

function feedbackCard(id, d) {
  const f = d.feedback;
  if (f.se_encontraram) return h('section.card', h('p.destaque', 'Vocês dois disseram que se encontraram. Que bom!'));
  if (!f.pode_responder) return null;
  if (f.minha_resposta) return h('section.card', h('p.pequeno', 'Obrigado por responder como foi.'));
  const opcoes = { sim: 'Sim, nos encontramos', nao_apareceu: `${d.com} não apareceu`, desmarcamos: 'Desmarcamos' };
  const seguroBox = h('fieldset', { hidden: true }, h('legend', 'Você se sentiu em segurança?'),
    radios('seguro', { sim: 'Sim', nao: 'Não' }, null));
  for (const i of seguroBox.querySelectorAll('input')) i.required = false;
  const detalhes = h('label', { hidden: true }, 'Quer contar o que aconteceu? Vai só para a moderação, sem seu nome aparecer para a pessoa.',
    h('textarea', { rows: 3, maxLength: 2000 }));
  const btn = h('button', { type: 'submit' }, 'Enviar');
  const form = h('form.card', h('h2', 'Vocês se encontraram?'), radios('encontro', opcoes, null), seguroBox, detalhes, btn);
  form.onchange = () => {
    const val = (n) => form.querySelector(`input[name=${n}]:checked`)?.value;
    seguroBox.hidden = val('encontro') !== 'sim';
    detalhes.hidden = seguroBox.hidden || val('seguro') !== 'nao';
    for (const i of seguroBox.querySelectorAll('input')) i.required = !seguroBox.hidden;
  };
  form.onsubmit = busy(btn, async () => {
    const val = (n) => form.querySelector(`input[name=${n}]:checked`)?.value;
    const seguro = val('seguro') ? val('seguro') === 'sim' : undefined;
    const r = await api.post(`/conversas/${id}/feedback`, {
      encontro: val('encontro'), seguro, detalhes: detalhes.querySelector('textarea').value || undefined,
    });
    toast(r.denuncia ? 'Enviamos para a moderação. Você pode bloquear a pessoa na conversa.' : 'Obrigado por responder.');
    route();
  });
  return form;
}

// Pergunta "tudo bem?" ou "chegou bem?" assim que o app abre ou recebe o aviso
let perguntaAberta = false;
async function perguntasPendentes() {
  if (perguntaAberta) return;
  const ativas = await api.get('/seguranca/ativas').catch(() => []);
  const s = ativas.find((x) => x.pergunta);
  if (!s) return;
  perguntaAberta = true;
  const titulo = s.pergunta === 'chegou_bem' ? 'Chegou bem?' : `Tudo bem no encontro com ${s.com}?`;
  const dlg = h('dialog', h('form', { method: 'dialog' }, h('h2', titulo),
    h('p.pequeno', `Se não responder em 30 minutos, avisamos ${s.contato}.`),
    h('div.acoes',
      h('button', { type: 'button', onclick: async () => { dlg.close(); await responder(s, s.pergunta === 'chegou_bem' ? 'cheguei' : 'tudo_bem')(); } },
        s.pergunta === 'chegou_bem' ? 'Cheguei bem' : 'Está tudo bem')),
    h('button.perigo.largo', { type: 'button', onclick: async () => { dlg.close(); await responder(s, 'ajuda')(); } }, 'Preciso de ajuda')));
  dlg.addEventListener('close', () => { dlg.remove(); perguntaAberta = false; });
  document.body.append(dlg);
  dlg.showModal();
}
