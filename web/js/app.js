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
};

async function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  const view = routes[name] || home;
  currentView = { name, arg };
  try {
    if (!['entrar', 'algoritmo', ''].includes(name)) await ensureMe();
    if (me?.status === 'suspended' && name !== 'conta') return suspensa();
    if (me && !me.perfil_completo && !['perfil', 'conta', 'algoritmo', 'entrar'].includes(name) && !(me.admin && name === 'moderacao')) return go('perfil');
    updateNav(name);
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
  nav.hidden = !me || !me.perfil_completo || me.status === 'suspended';
  const tab = ['conversa', 'encontro'].includes(name) ? 'conversas' : name;
  for (const a of nav.querySelectorAll('a')) a.classList.toggle('ativo', a.dataset.tab === tab);
}

function onLiveEvent(ev) {
  if (ev.tipo === 'mensagem' && currentView?.name === 'conversa' && currentView.arg === ev.conversa) {
    appendMessage(ev.mensagem);
    return;
  }
  if (ev.tipo === 'seguranca') return perguntasPendentes();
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
        h('dt', 'Licença'), h('dd', inst.licenca)),
      h('a', { href: '#/algoritmo' }, 'Como as sugestões são escolhidas')),
    h('p.pequeno', 'Só para maiores de 18 anos.'),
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
      h('img', { src: p.url, alt: 'Sua foto', loading: 'lazy' }),
      h('button.remover', { type: 'button', 'aria-label': 'Remover foto', onclick: async () => {
        try { await api.del(`/eu/fotos/${p.id}`); me.fotos = me.fotos.filter((x) => x.id !== p.id); drawPhotos(); } catch (e) { toast(e.message); }
      } }, '×'))),
    me.fotos.length < 6 && h('label.foto.adicionar', '+ Foto',
      h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (e) => {
        const file = e.target.files[0]; if (!file) return;
        toast('Enviando foto…');
        try { me.fotos.push(await api.upload('/eu/fotos', file)); drawPhotos(); } catch (err) { toast(err.message); }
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
    h('section.card', h('h2', 'Fotos'), h('p.pequeno', 'Pelo menos 1. Tiramos a localização escondida das fotos automaticamente.'), fotos),
    h('section.card', h('h2', 'Sobre você'),
      h('label', 'Nome', f.nome),
      h('label', 'Data de nascimento', f.nascimento, me.nascimento && h('span.pequeno', 'Não pode ser alterada.')),
      h('fieldset', h('legend', 'Você é'), radios('genero', LABELS.genero, me.genero)),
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
    h('header', h('h2', p.nome, p.idade && h('span.idade', `, ${p.idade}`)),
      h('p.meta', [LABELS.intencao[p.intencao], p.distancia || p.cidade].filter(Boolean).join(' · '))),
    p.fotos.map((f, i) => h('figure', h('img', { src: f.url, alt: `Foto ${i + 1} de ${p.nome}`, loading: i ? 'lazy' : 'eager' }),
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
  const anexar = h('input', { type: 'checkbox', checked: true });
  const bloquear = h('input', { type: 'checkbox', checked: true });
  const sendBtn = h('button.perigo', { type: 'button' }, 'Enviar denúncia');
  const blockBtn = h('button.secundario', { type: 'button' }, 'Só bloquear');
  const dlg = h('dialog', h('form', { method: 'dialog' }, h('h2', `Denunciar ${p.nome}`),
    h('label', 'Motivo', sel), h('label', 'Detalhes', det),
    mensagens.length > 0 && h('label.inline', anexar, ' Anexar as mensagens da conversa'),
    h('label.inline', bloquear, ' Bloquear também'),
    h('p.pequeno', 'A moderação responde em até 24 horas. A pessoa não fica sabendo quem denunciou.'),
    h('div.acoes', blockBtn, sendBtn),
    h('button.link', { type: 'button', onclick: () => dlg.close() }, 'Cancelar')));
  sendBtn.onclick = busy(sendBtn, async () => {
    if (!sel.value) throw new Error('Escolha um motivo.');
    await api.post('/denunciar', { usuario: p.id, motivo: sel.value, detalhes: det.value || undefined, anexar_mensagens: anexar.checked, bloquear: bloquear.checked });
    dlg.close(); toast('Denúncia enviada. Obrigado por avisar.'); go('hoje');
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

  render(h('h1', 'Conta'),
    h('section.card', h('h2', me.nome), h('p.pequeno', me.email), h('a.botao', { href: '#/perfil' }, 'Editar perfil')),
    h('section.card', h('h2', 'Privacidade'),
      h('label.inline', discreto, ' Modo discreto: só aparecer para quem eu curti'),
      h('p.pequeno', pausado ? 'Seu perfil está pausado.' : 'Pausar esconde seu perfil sem perder as conversas.'), pauseBtn),
    h('section.card', h('h2', 'Seus dados'),
      h('a.botao.secundario', { href: '/api/eu/exportar', download: 'meus-dados-laco.json' }, 'Baixar todos os meus dados'),
      h('a', { href: '#/algoritmo' }, 'Como as sugestões são escolhidas')),
    me.admin && h('section.card', h('h2', 'Moderação'), h('a.botao', { href: '#/moderacao' }, 'Abrir fila de denúncias')),
    h('div.acoes', sairBtn, apagarBtn));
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
  const a = await api.get('/instancia/algoritmo');
  const nomes = { compatibilidade: 'Respostas em comum', intencao: 'Mesma intenção', distancia: 'Distância', interesse_mutuo: 'A pessoa já curtiu você', justica: 'Justiça de exposição' };
  render(h('header.topo', h('a', { href: me ? '#/hoje' : '#/entrar', 'aria-label': 'Voltar' }, '←'), h('h1', 'Como escolhemos')),
    h('section.card', h('p', 'O código do algoritmo é aberto. Estes são os pesos que esta instância usa agora (versão ', a.versao, ').'),
      h('ul.pesos', Object.entries(a.pesos).map(([k, v]) => h('li', h('span', nomes[k] || k), h('span.barra', { style: `--v:${v}` }), h('strong', `${Math.round(v * 100)}%`))))),
    h('section.card', h('h2', 'As etapas'), h('ol', a.etapas.map((e) => h('li', e)))),
    h('section.card', h('h2', 'O que nunca é usado'), h('ul', a.nunca_usa.map((e) => h('li', e)))),
    h('section.card', h('h2', 'Limites'), h('ul',
      h('li', `Até ${a.limites.sugestoes_por_dia} sugestões por dia`),
      h('li', `Até ${a.limites.conversas_ativas_max} conversas ativas ao mesmo tempo`),
      h('li', `Cada perfil aparece no máximo ${a.limites.teto_exposicao_dia} vezes por dia, somando todo mundo`))));
}

async function moderacao(status = 'aberta') {
  const [fila, recursos] = await Promise.all([api.get(`/moderacao/denuncias?status=${status}`), api.get('/moderacao/recursos')]);
  const decide = (url, acao, label, cls) => {
    const b = h(`button.${cls}`, label);
    b.onclick = busy(b, async () => {
      const motivo = window.prompt('Motivo da decisão (a pessoa vai ler):');
      if (!motivo) return;
      await api.post(url, { acao, motivo }); toast('Decisão registrada.'); moderacao(status);
    });
    return b;
  };
  render(h('header.topo', h('a', { href: '#/conta', 'aria-label': 'Voltar' }, '←'), h('h1', 'Moderação')),
    h('div.abas', Object.entries({ aberta: 'Abertas', arquivada: 'Arquivadas', suspensao: 'Com suspensão' }).map(([s, label]) => h('button', { class: s === status ? 'ativo' : 'secundario', onclick: () => moderacao(s) }, label))),
    fila.length === 0 && h('p.pequeno', 'Nada aqui.'),
    fila.map((r) => h('section.card', { class: r.prioridade ? 'prioridade' : '' },
      h('h2', r.motivo, r.prioridade && h('span.etiqueta', 'Prioridade')),
      h('p.pequeno', `${new Date(r.criada_em).toLocaleString('pt-BR')} · denunciado: ${r.denunciado.nome || '(conta apagada)'} · ${r.denunciado.denuncias_contra} denúncia(s) no total`),
      r.detalhes && h('blockquote', r.detalhes),
      r.evidencias.length > 0 && h('details', h('summary', `${r.evidencias.length} mensagens anexadas`),
        h('ul.mensagens', r.evidencias.map((e) => h('li', { class: e.de === 'denunciado' ? 'dela' : 'minha' }, h('p', e.texto))))),
      r.decisao && h('p', h('strong', 'Decisão: '), r.decisao),
      r.status === 'aberta' && h('div.acoes', decide(`/moderacao/denuncias/${r.id}`, 'arquivar', 'Arquivar', 'secundario'),
        decide(`/moderacao/denuncias/${r.id}`, 'suspender', 'Suspender conta', 'perigo')))),
    h('h2', 'Recursos'),
    recursos.length === 0 && h('p.pequeno', 'Nenhum recurso pendente.'),
    recursos.map((u) => h('section.card', h('h2', u.nome || u.email), h('p.pequeno', 'Motivo da suspensão: ', u.motivo), h('blockquote', u.recurso),
      h('div.acoes', decide(`/moderacao/recursos/${u.id}`, 'negar', 'Manter suspensão', 'secundario'),
        decide(`/moderacao/recursos/${u.id}`, 'aceitar', 'Reativar conta', '')))));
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
