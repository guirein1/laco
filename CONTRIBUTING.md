# Como contribuir com o Laço

Obrigado pelo interesse! O Laço é software livre e aceita contribuições de qualquer pessoa.

## Antes de começar

- Para mudanças grandes (novo recurso, mudança no algoritmo, no banco ou na privacidade), abra uma issue primeiro para combinar o caminho.
- Mudanças no algoritmo de sugestões precisam explicar o efeito para a pessoa usuária. O critério do projeto é o bem de quem usa o app, não o tempo de tela.
- Nunca inclua dados reais de pessoas, senhas, chaves ou arquivos `.env` em commits, issues ou testes.

## Rodando localmente

Veja o [README](README.md). Rode os testes antes de abrir o pull request:

```bash
cd server && npm test
```

## Certificado de Origem do Desenvolvedor (DCO)

O projeto usa o [Developer Certificate of Origin 1.1](https://developercertificate.org/) em vez de um acordo de cessão de direitos. Ao assinar um commit, você declara que escreveu a mudança (ou tem o direito de enviá-la) e que ela pode ser distribuída sob a licença do projeto. Você continua dono(a) dos direitos autorais da sua contribuição.

Assine cada commit com `-s`:

```bash
git commit -s -m "Explica o motivo da sugestão no cartão"
```

Isso adiciona ao final da mensagem uma linha como:

```
Signed-off-by: Seu Nome <seu@email>
```

Use seu nome real ou o nome pelo qual você é conhecido(a) publicamente. Pull requests com commits sem `Signed-off-by` não serão aceitos. Para assinar commits que já foram feitos: `git rebase --signoff main`.

## Licenças

- Servidor (`server/` e raiz): [AGPL-3.0-or-later](LICENSE).
- App web (`web/`): [GPL-3.0-or-later](web/LICENSE).

Ao contribuir, você concorda que sua contribuição seja distribuída sob a licença da pasta que ela altera.

## Segurança

Encontrou uma falha de segurança ou de privacidade? Não abra uma issue pública. Use o aviso privado de vulnerabilidade do GitHub (aba Security, "Report a vulnerability").
