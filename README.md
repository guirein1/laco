# Laço

App de relacionamento brasileiro, aberto e centrado em quem usa. Poucas pessoas por dia, escolhidas com transparência, e nada do que aumenta a chance de match é vendido.

Esta pasta é o **MVP (versão 0.1)**: um servidor e um app web leve que roda no navegador do celular (PWA, dá para "instalar" na tela inicial).

## Subir com Docker

Precisa de Docker com o Compose (v2.20 ou mais novo).

```bash
cp .env.example .env        # ajuste o que quiser; para testar, pode deixar como está
docker compose up -d --build
```

- App: http://localhost:3000
- Caixa de e-mail de teste (onde chegam os códigos de login): http://localhost:8025

Para ver o app com gente dentro, crie perfis de demonstração na sua cidade:

```bash
docker compose exec app node src/seed-demo.js "Curitiba"
```

Depois entre com seu e-mail, monte o perfil com a mesma cidade e as sugestões aparecem. Para entrar como um perfil de demonstração, use o e-mail dele (ex.: `bruno.curitiba@demo.laco`) e pegue o código no Mailpit. Para apagar os perfis de demonstração:

```bash
docker compose exec db psql -U laco -c "DELETE FROM users WHERE email LIKE '%@demo.laco'"
```

Para ser moderador(a), coloque seu e-mail em `ADMIN_EMAILS` no `.env`, rode `docker compose up -d` e entre de novo. A fila fica em **Conta → Moderação**.

Para testar no celular na mesma rede Wi-Fi, abra `http://IP-DO-COMPUTADOR:3000`. A localização aproximada só funciona com HTTPS (ou em `localhost`).

## O que o MVP faz

| Área | O que tem |
| --- | --- |
| Cadastro | Login sem senha, por código de 6 dígitos no e-mail. Só maiores de 18. Ficha pública da instância antes de entrar. |
| Perfil | Até 6 fotos (comprimidas e sem localização escondida), intenção (sério, casual, amizade, ainda descobrindo), 15 perguntas, faixa de idade e distância. |
| Sugestões do dia | Até 8 por dia, uma de cada vez, cada uma com "Por que você está vendo esta pessoa?". Sem swipe. |
| Curtidas | Curtir o perfil, uma foto ou uma resposta, com comentário. Quem te curtiu aparece para todo mundo, de graça. |
| Conversas | No máximo 5 ativas. Encerrar com despedida pronta libera espaço e apaga a conversa dos dois lados. Tempo real por WebSocket. |
| Alerta de golpe | Aviso para quem recebe quando a mensagem fala de Pix, dinheiro, investimento, link ou pede para ir para o WhatsApp. Não bloqueia nada. |
| Segurança | Denúncia em dois toques, escolhendo o trecho da conversa que vira prova; bloqueio; fotos só para quem está logado e não foi bloqueado. |
| Plano de encontro | Local e horário combinados dentro da conversa (um propõe, o outro confirma). Link para um contato de confiança abrir sem conta (pronto para mandar pelo WhatsApp), check-in uma hora depois do início e no horário de volta, alerta ao contato se não houver resposta em 30 minutos e botão "preciso de ajuda". Depois, "nos encontramos?": os dois dizendo sim aparece na conversa; insegurança vira denúncia e furos repetidos vão para a moderação. Prazos em `/api/instancia/encontro`. |
| Moderação | Fila com prioridade e prazo (2 h para violência e menor de idade, 12 h para golpe e nudez, 24 h o resto). Detecção automática, rodando na própria máquina e sem API paga: nudez em fotos (modelo aberto, a foto fica escondida até alguém olhar), a mesma foto em outra conta (perfil falso) e o mesmo pedido de dinheiro para 3+ pessoas. A máquina só sinaliza; quem decide é uma pessoa. Toda decisão exige motivo e fica num registro que não se apaga. Quem tem uma foto removida recebe aviso no app e por e-mail, com o motivo. Recurso analisado depois. |
| Seus dados | Termos e política de privacidade, consentimento separado para dados sensíveis, pausar, modo discreto, baixar tudo em JSON, apagar a conta em um passo e prazos de retenção automáticos. |
| Gênero e acessibilidade | Além do gênero usado nas sugestões, a pessoa pode dizer com as próprias palavras como se descreve, os pronomes e a orientação (escondida por padrão, nunca muda quem ela vê). Descrição de foto para leitor de tela, foco que acompanha a troca de tela, link "pular para o conteúdo", contorno de foco visível e respeito a "reduzir movimento". |
| Transparência | Pesos do algoritmo publicados em `/api/instancia/algoritmo` e na tela "Como escolhemos". |

## O algoritmo

Todo o algoritmo está em [`server/src/matching.js`](server/src/matching.js), num arquivo só, com os pesos no topo:

1. **Filtros mútuos**: gênero e interesse, idade e intenção dos dois lados, distância dentro do raio dos dois (ou mesma cidade, sem localização), sem bloqueios, sem "agora não".
2. **Pontuação**: respostas em comum (35%), mesma intenção (15%), distância (15%), a pessoa já curtiu você (20%) e justiça de exposição (15%). Ser curtido em geral pesa no máximo 4%.
3. **Teto de exposição**: cada perfil aparece no máximo 30 vezes por dia, somando todo mundo. Quem apareceu pouco na semana ganha bônus.
4. **Lote do dia**: as 8 melhores ficam guardadas com o porquê (os três fatores que mais pesaram).

Nunca usa pagamento, tempo de tela, raça, renda ou semelhança de rosto.

## Como o código está organizado

```
laco/
├── docker-compose.yml   banco (PostgreSQL 17), app e Mailpit
├── Dockerfile
├── server/              Node 22 + Fastify (AGPLv3)
│   ├── migrations/      esquema do banco
│   ├── src/matching.js  algoritmo de sugestões
│   ├── src/scam.js      alerta de golpe
│   ├── src/routes/      API (auth, perfil, descoberta, chat, segurança, conta, moderação)
│   └── test/            testes automáticos
└── web/                 app web em JavaScript puro, sem build (GPLv3)
```

## Desenvolvimento sem Docker

```bash
cd server
npm install
DATABASE_URL=postgres://laco:laco@localhost:5432/laco LACO_DEV=1 npm start
```

Testes (precisam de um banco PostgreSQL vazio só para eles):

```bash
TEST_DATABASE_URL=postgres://laco:laco@localhost:5432/laco_teste npm test
```

## Verificação de idade

O ECA Digital (Lei 15.211/2025, art. 9º) proíbe a autodeclaração de idade, e o [guia da ANPD sobre aferição de idade](https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia-mecanismos-de-afericao-de-idade.pdf/@@display-file/file) pede verificação antes do acesso em serviços de risco alto, como um app de encontros. Por isso, depois de montar o perfil, a pessoa só usa o app com a idade confirmada:

1. Envia a foto de um documento oficial com foto (RG, CIN, CNH ou passaporte).
2. Envia uma selfie cumprindo um desafio aleatório (um número escrito num papel e um gesto), que serve de prova de vida.
3. Alguém da moderação compara rosto, desafio e documento em **Conta > Verificações de idade** e digita a data de nascimento que está no documento. Essa data substitui a declarada. Se for menor de 18, a conta é suspensa.

Sem custo por verificação e sem mandar documento para terceiros. As imagens ficam cifradas (AES-256-GCM) numa pasta separada das fotos de perfil e são apagadas assim que a decisão é tomada; tentativas abandonadas somem em 7 dias. Fica só o resultado, a data e quem decidiu. Ninguém aprova a própria verificação.

Configure no `.env`:

- `AGE_CHECK_KEY`: chave que cifra as imagens. Gere com `openssl rand -base64 32` e guarde junto do backup (sem ela as imagens pendentes não abrem). Obrigatória fora do modo dev.
- `AGE_VERIFICATION=desligada`: só para desenvolvimento ou instância fechada de teste.

Se você é a única pessoa da moderação, outra pessoa precisa aprovar a sua verificação, ou você registra a sua no banco: `UPDATE users SET age_verified_at = now(), age_verified_method = 'manual_admin' WHERE email = 'voce@exemplo.com';`

## Roadmap até o lançamento

O MVP funciona, mas ainda não está pronto para o público. A ordem combinada é esta:

1. **LGPD.** Política de privacidade e termos de uso em pt-BR, consentimento específico para dados sensíveis (gênero, interesse e intenção revelam vida sexual), direitos do titular (exportar, corrigir, apagar, retirar consentimento), prazos de retenção aplicados pelo servidor, encarregado (DPO) publicado e minimização de dados. Os textos jurídicos precisam de revisão de advogado antes do lançamento.
2. **Verificação de idade (ECA Digital).** Feito: documento e selfie com revisão humana (veja acima).
3. **Moderação de verdade.** Feito: detecção local de nudez, foto repetida e golpe em massa, fila com prazo e registro de decisões.
4. **Operação.** Feito: backup criptografado fora do servidor, monitor com alertas e e-mail transacional de verdade. Guia em [`deploy/OPERACAO.md`](deploy/OPERACAO.md).
5. **Plano de encontro.** Feito: contato de confiança com link, check-in, alerta e "nos encontramos?".
6. **O resto.** Feito:
   - Aviso para a pessoa quando a moderação remove uma foto dela, com o motivo.
   - Gênero e orientação mais inclusivos (identidade em texto livre, pronomes, orientação opcional e escondida por padrão) e uma primeira rodada de acessibilidade (descrição de foto, foco, contraste de foco, reduzir movimento). Falta testar com leitor de tela de verdade.
   - Métricas que respeitam quem usa: números agregados em `/api/instancia/numeros` e na tela "Como escolhemos", sem rastreio individual.
   - Apoio voluntário via Pix, sem vender vantagem: `INSTANCE_PIX_KEY` no `.env` mostra chave e Pix copia e cola em Conta; o app não registra quem apoiou.
   - SMS só para confirmar telefone, nunca para entrar, com envio plugável (`SMS_PROVIDER`: desligado, log ou webhook para um gateway seu). Nenhum provedor contratado.
   - Fotos em S3/MinIO, opcional (`PHOTOS_STORAGE=s3`). O padrão continua sendo o disco.

   Deixado para depois, com motivo e plano em [`docs/DEPOIS.md`](docs/DEPOIS.md): criptografia ponta a ponta no chat, pareamento global estilo Gale-Shapley e app nativo.
7. **Pote de moderação.** Implementado como voluntariado (veja [`docs/POTE_MODERACAO.md`](docs/POTE_MODERACAO.md)). Feito: candidatura, aprovação e níveis; dupla checagem cega com desempate e gabarito; limites de tempo e pausa; contas públicas e pote calculado como simulação (`POTE_MODO=simulacao`), sem pagamento. Moderadores da comunidade se candidatam e são aprovados pelo gestor da instância, por indicação de outro moderador ou por entrevista, em três níveis de confiança (documento de identidade só no nível máximo, com termo de confidencialidade). Cada caso vai para dois moderadores sorteados que votam sem ver o voto do outro; se discordam, um terceiro desempata, e casos de gabarito misturados na fila medem a precisão. Parte pública da receita, depois dos custos e de um fundo de reserva, vira um pote mensal dividido por volume com retorno decrescente vezes precisão, com teto individual. Limites de tempo e de exposição por dia e por semana, sem incentivo a jornada longa: o pote é complemento, não renda principal. Contas publicadas num painel aberto. Desligado por padrão em instâncias self-host. A forma jurídica (voluntariado, cooperativa de trabalho ou autônomo por MEI/RPA) depende de parecer de advogado e contador antes de qualquer pagamento.

## Privacidade e LGPD

- Textos em [`web/privacidade.html`](web/privacidade.html) e [`web/termos.html`](web/termos.html). Eles puxam controlador, encarregado e prazos de `/api/instancia`. **São rascunhos sem revisão jurídica.**
- Ao mudar qualquer um dos dois, mude `TERMS_VERSION` em [`server/src/privacy.js`](server/src/privacy.js): todo mundo aceita de novo no próximo acesso.
- Consentimento para dados sensíveis é separado do aceite dos termos e fica registrado (tabela `consent_events`). Quem retira sai das sugestões, e o interesse e a intenção são apagados.
- Prazos de retenção ficam em `RETENTION`, no mesmo arquivo. O servidor apaga o que venceu ao iniciar e a cada 6 horas, inclusive contas sem login há `INACTIVE_ACCOUNT_DAYS` dias (padrão: 730).
- Preencha `INSTANCE_CONTROLLER`, `INSTANCE_DPO_NAME` e `INSTANCE_DPO_EMAIL` no `.env`.

## Produção

Antes de abrir para o público: HTTPS na frente (Caddy ou Nginx), `SECURE_COOKIES=1`, `LACO_DEV=0`, senha forte no banco, SMTP de verdade no `.env`, `SOURCE_URL` apontando para o código que você roda, controlador e encarregado preenchidos, termos revisados por advogado, backup do volume `db` e do volume `uploads`, e `AGE_CHECK_KEY` definida (verificação de idade ligada).

## Licença

Servidor em [AGPL-3.0-or-later](LICENSE): quem oferece o Laço modificado pela internet precisa publicar o código, inclusive o algoritmo. O app web em `web/` é GPL-3.0-or-later. Contribuições com `Signed-off-by` (DCO).
