// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, login, client, person, uploadPhoto } from './helpers.js';
import { purgeExpired } from '../src/privacy.js';

let ctx;
before(async () => { ctx = await setup(); });
after(async () => { await ctx.close(); });

test('login por código cria conta e sessão', async () => {
  const { app } = ctx;
  const { cookie, body } = await login(app, 'Ana@Exemplo.com');
  assert.equal(body.perfil_completo, false);
  const me = (await client(app, cookie).get('/api/eu')).json();
  assert.equal(me.email, 'ana@exemplo.com');
});

test('código errado conta tentativas e bloqueia após 5', async () => {
  const { app } = ctx;
  await app.inject({ method: 'POST', url: '/api/entrar/codigo', payload: { email: 'x@exemplo.com' } });
  for (let i = 0; i < 5; i++) {
    const r = await app.inject({ method: 'POST', url: '/api/entrar/verificar', payload: { email: 'x@exemplo.com', codigo: '000000' } });
    assert.equal(r.statusCode, 400);
  }
  const r = await app.inject({ method: 'POST', url: '/api/entrar/verificar', payload: { email: 'x@exemplo.com', codigo: '000000' } });
  assert.match(r.json().erro, /Muitas tentativas|incorreto/);
});

test('menor de 18 não entra', async () => {
  const { app } = ctx;
  const { cookie } = await login(app, 'jovem@exemplo.com');
  await client(app, cookie).post('/api/eu/consentimento', { termos: true, dados_sensiveis: true });
  const r = await client(app, cookie).put('/api/eu/perfil', {
    nome: 'J', nascimento: '2012-01-01', genero: 'homem', interesse: ['mulher'], intencao: 'serio', cidade: 'Curitiba',
  });
  assert.equal(r.statusCode, 403);
});

test('fluxo completo: sugestão com porquê, curtida visível, match, chat com alerta, limite, denúncia', async () => {
  const { app } = ctx;
  const ana = await person(app, 'ana2@exemplo.com', {}, [{ pergunta_id: 1, opcao: 0, importante: true }, { pergunta_id: 2, opcao: 2 }]);
  const bruno = await person(app, 'bruno@exemplo.com', { genero: 'homem', interesse: ['mulher'] }, [{ pergunta_id: 1, opcao: 0 }, { pergunta_id: 2, opcao: 2 }]);
  // incompatíveis: intenção amizade, outra cidade, gênero errado
  await person(app, 'caio@exemplo.com', { genero: 'homem', interesse: ['mulher'], intencao: 'amizade' });
  await person(app, 'davi@exemplo.com', { genero: 'homem', interesse: ['mulher'], cidade: 'Recife' });
  await person(app, 'eva@exemplo.com', { genero: 'mulher', interesse: ['homem'] });

  const hoje = (await ana.get('/api/hoje')).json();
  assert.deepEqual(hoje.sugestoes.map((s) => s.nome), ['bruno']);
  const sug = hoje.sugestoes[0];
  assert.ok(sug.por_que.length >= 1 && sug.por_que.length <= 3);
  assert.ok(sug.por_que.some((r) => r.texto.includes('Você quer ter filhos?')), JSON.stringify(sug.por_que));
  assert.equal(sug.email, undefined);
  assert.equal(sug.nascimento, undefined);

  // não dá para curtir quem nunca apareceu
  const eva = await person(app, 'eva2@exemplo.com', { cidade: 'Recife' });
  assert.equal((await bruno.post('/api/curtir', { para: eva.id })).statusCode, 404, 'não curte quem nunca apareceu');
  assert.ok((await bruno.get('/api/hoje')).json().sugestoes.some((s) => s.id === ana.id));
  assert.equal((await bruno.post('/api/curtir', { para: ana.id, tipo: 'resposta', ref: '2' })).statusCode, 200);

  // Ana vê a curtida de Bruno de graça
  const curtidas = (await ana.get('/api/curtidas')).json();
  assert.equal(curtidas.length, 1);
  assert.equal(curtidas[0].nome, 'bruno');

  const m = (await ana.post('/api/curtir', { para: bruno.id, tipo: 'foto', comentario: 'Que foto boa!' })).json();
  assert.ok(m.match);

  const conversas = (await bruno.get('/api/conversas')).json();
  assert.equal(conversas.ativas, 1);
  const conv = conversas.conversas[0];
  const msgs0 = (await bruno.get(`/api/conversas/${conv.id}/mensagens`)).json();
  assert.equal(msgs0.mensagens[0].texto, 'Que foto boa!');

  await bruno.post(`/api/conversas/${conv.id}/mensagens`, { texto: 'Oi! Me faz um pix de 200 reais?' });
  const paraAna = (await ana.get(`/api/conversas/${conv.id}/mensagens`)).json();
  const ultima = paraAna.mensagens.at(-1);
  assert.equal(ultima.minha, false);
  assert.ok(ultima.alertas.some((a) => a.tipo === 'dinheiro'));
  const paraBruno = (await bruno.get(`/api/conversas/${conv.id}/mensagens`)).json();
  assert.deepEqual(paraBruno.mensagens.at(-1).alertas, []);

  // denúncia anexa mensagens e bloqueia
  const den = await ana.post('/api/denunciar', { usuario: bruno.id, motivo: 'golpe', detalhes: 'Pediu Pix' });
  assert.equal(den.statusCode, 200);
  assert.equal((await ana.get('/api/conversas')).json().ativas, 0);
  const brunoConv = (await bruno.get('/api/conversas')).json();
  assert.equal(brunoConv.conversas.length, 1);
  assert.equal(brunoConv.conversas[0].encerrada, true);
  void eva;
});

test('moderação suspende com motivo; pessoa vê motivo e recorre', async () => {
  const { app, pool } = ctx;
  const { rows: [adm] } = await pool.query(`INSERT INTO users (email, is_admin) VALUES ('mod@exemplo.com', true) RETURNING id`);
  const mod = client(app, (await login(app, 'mod@exemplo.com')).cookie);
  void adm;
  const fila = (await mod.get('/api/moderacao/denuncias')).json();
  assert.equal(fila.length, 1);
  assert.equal(fila[0].prioridade, 2);
  assert.equal(fila[0].atrasada, false);
  assert.ok(fila[0].evidencias.some((e) => e.texto.includes('pix')));

  const semMotivo = await mod.post(`/api/moderacao/denuncias/${fila[0].id}`, { acao: 'suspender' });
  assert.equal(semMotivo.statusCode, 400);
  await mod.post(`/api/moderacao/denuncias/${fila[0].id}`, { acao: 'suspender', motivo: 'Pedido de dinheiro a outra pessoa (golpe).' });

  const bruno = client(app, (await login(app, 'bruno@exemplo.com')).cookie);
  const me = (await bruno.get('/api/eu')).json();
  assert.equal(me.status, 'suspended');
  assert.match(me.motivo_suspensao, /golpe/);
  assert.equal((await bruno.get('/api/hoje')).statusCode, 403);
  assert.equal((await bruno.post('/api/eu/recurso', { texto: 'Foi uma brincadeira, peço revisão.' })).statusCode, 200);
  const recursos = (await mod.get('/api/moderacao/recursos')).json();
  assert.equal(recursos.length, 1);
  await mod.post(`/api/moderacao/recursos/${recursos[0].id}`, { acao: 'aceitar', motivo: 'Primeira ocorrência, advertência.' });
  assert.equal((await bruno.get('/api/eu')).json().status, 'active');

  // não-moderador não acessa
  assert.equal((await bruno.get('/api/moderacao/denuncias')).statusCode, 403);
});

test('limite de 5 conversas ativas', async () => {
  const { app } = ctx;
  const lia = await person(app, 'lia@exemplo.com', { cidade: 'Natal' });
  const homens = [];
  for (let i = 0; i < 6; i++) homens.push(await person(app, `h${i}@exemplo.com`, { genero: 'homem', interesse: ['mulher'], cidade: 'Natal' }));
  const sug = (await lia.get('/api/hoje')).json().sugestoes;
  assert.equal(sug.length, 6);
  for (const h of homens) {
    await h.get('/api/hoje');
    await h.post('/api/curtir', { para: lia.id });
  }
  for (let i = 0; i < 5; i++) {
    const r = await lia.post('/api/curtir', { para: homens[i].id });
    assert.ok(r.json().match, r.body);
  }
  const cheio = await lia.post('/api/curtir', { para: homens[5].id });
  assert.equal(cheio.statusCode, 409);
  // encerrar uma libera espaço
  const conv = (await lia.get('/api/conversas')).json();
  await lia.post(`/api/conversas/${conv.conversas[0].id}/encerrar`, { mensagem: conv.despedidas_prontas[0] });
  assert.ok((await lia.post('/api/curtir', { para: homens[5].id })).json().match);
});

test('modo discreto, pausa, exportar e apagar', async () => {
  const { app, pool } = ctx;
  const rita = await person(app, 'rita@exemplo.com', { cidade: 'Belém' });
  const tom = await person(app, 'tom@exemplo.com', { genero: 'homem', interesse: ['mulher'], cidade: 'Belém', discreto: true });
  assert.equal((await rita.get('/api/hoje')).json().sugestoes.length, 0, 'discreto não aparece');

  await pool.query('DELETE FROM suggestions');
  await tom.put('/api/eu/perfil', { discreto: false });
  await tom.post('/api/eu/pausar', { pausado: true });
  assert.equal((await rita.get('/api/hoje')).json().sugestoes.length, 0, 'pausado não aparece');

  await pool.query('DELETE FROM suggestions');
  await tom.post('/api/eu/pausar', { pausado: false });
  assert.equal((await rita.get('/api/hoje')).json().sugestoes.length, 1);

  const exp = await tom.get('/api/eu/exportar');
  assert.equal(exp.statusCode, 200);
  assert.equal(exp.json().conta.email, 'tom@exemplo.com');

  assert.equal((await tom.del('/api/eu', {})).statusCode, 400);
  assert.equal((await tom.del('/api/eu', { confirmar: 'APAGAR' })).statusCode, 200);
  const { rowCount } = await pool.query(`SELECT 1 FROM users WHERE email = 'tom@exemplo.com'`);
  assert.equal(rowCount, 0);
});

test('fotos exigem login e somem para quem foi bloqueado', async () => {
  const { app } = ctx;
  const a = await person(app, 'foto1@exemplo.com', { cidade: 'Manaus' });
  const b = await person(app, 'foto2@exemplo.com', { cidade: 'Manaus', genero: 'homem', interesse: ['mulher'] });
  const url = a.me.fotos[0].url;
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401);
  assert.equal((await b.get(url)).statusCode, 200);
  await a.post('/api/bloquear', { usuario: b.id });
  assert.equal((await b.get(url)).statusCode, 404);
});

test('ficha da instância e algoritmo são públicos', async () => {
  const { app } = ctx;
  const alg = (await app.inject({ method: 'GET', url: '/api/instancia/algoritmo' })).json();
  assert.ok(alg.pesos.compatibilidade > 0);
  assert.ok(alg.nunca_usa.some((x) => x.includes('Pagamento')));
});

test('LGPD: sem consentimento não monta perfil; retirar tira das sugestões; exportar mostra o histórico', async () => {
  const { app } = ctx;
  const { cookie } = await login(app, 'nina@exemplo.com');
  const nina = client(app, cookie);
  assert.equal((await nina.get('/api/eu')).json().consentimento_pendente, true);
  const perfil = { nome: 'Nina', nascimento: '1990-01-01', genero: 'mulher', interesse: ['homem'], intencao: 'serio', cidade: 'Natal' };
  assert.equal((await nina.put('/api/eu/perfil', perfil)).statusCode, 403);
  assert.equal((await nina.post('/api/eu/consentimento', { termos: false })).statusCode, 400);

  const leo = await person(app, 'leo@exemplo.com', { genero: 'homem', interesse: ['mulher'], cidade: 'Natal' });
  await nina.post('/api/eu/consentimento', { termos: true, dados_sensiveis: true });
  assert.equal((await nina.put('/api/eu/perfil', perfil)).statusCode, 200);
  await uploadPhoto(app, cookie);
  const ninaId = (await nina.get('/api/eu')).json().id;
  const sugeridos = async () => (await leo.get('/api/hoje')).json().sugestoes.map((p) => p.id);
  assert.ok((await sugeridos()).includes(ninaId));

  await nina.post('/api/eu/consentimento', { dados_sensiveis: false });
  const me = (await nina.get('/api/eu')).json();
  assert.equal(me.consentimento_pendente, true);
  assert.deepEqual(me.interesse, []);
  assert.ok(!(await sugeridos()).includes(ninaId), 'sem consentimento não aparece');
  assert.equal((await nina.get('/api/hoje')).statusCode, 403);

  const exp = (await nina.get('/api/eu/exportar')).json();
  assert.deepEqual(exp.consentimentos.map((c) => [c.tipo, c.aceito]),
    [['termos', true], ['dados_sensiveis', true], ['dados_sensiveis', false]]);
  assert.equal((await nina.get('/api/eu/exportar')).statusCode, 200, 'direitos continuam sem consentimento');
});

test('LGPD: retenção apaga o que passou do prazo e contas inativas', async () => {
  const { app, pool } = ctx;
  const velho = await person(app, 'velho@exemplo.com', { cidade: 'Macapá' });
  const ativo = await person(app, 'ativo@exemplo.com', { cidade: 'Macapá', genero: 'homem', interesse: ['mulher'] });
  await pool.query(`UPDATE login_codes SET created_at = now() - interval '2 days'`);
  await pool.query(`INSERT INTO suggestions (user_id, target_id, day, score, reasons) VALUES ($1, $2, '2020-01-01', 1, '[]')`, [ativo.id, velho.id]);
  await pool.query(`UPDATE users SET last_seen_at = now() - interval '800 days' WHERE id = $1`, [velho.id]);
  const n = await purgeExpired(pool);
  assert.ok(n.codigos >= 1);
  assert.ok(n.sugestoes >= 1);
  assert.equal(n.contas_inativas, 1);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE id = $1', [velho.id])).rowCount, 0);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE id = $1', [ativo.id])).rowCount, 1);
});

test('ficha da instância publica encarregado e prazos de retenção', async () => {
  const inst = (await ctx.app.inject({ url: '/api/instancia' })).json();
  assert.ok(inst.encarregado);
  assert.equal(inst.retencao.conta_inativa_dias, 730);
  assert.ok(inst.versao_termos);
});
