# Deixado para depois

Três itens do roadmap ficaram de fora de propósito. Este arquivo registra por quê, o que precisa existir antes e um esboço de como fazer, para quem pegar o trabalho não começar do zero.

## 1. Criptografia ponta a ponta no chat

**Hoje:** as mensagens viajam com HTTPS e ficam no banco em texto. Quem administra o servidor consegue lê-las, e a política de privacidade diz isso. Elas somem dos dois lados quando a conversa é encerrada.

**Por que não agora:** três partes do app dependem de o servidor ler a mensagem, e cada uma precisa ser refeita antes de cifrar:

- **Denúncia com trecho da conversa.** Hoje o servidor anexa as mensagens escolhidas. Com E2E, quem denuncia envia o trecho já decifrado, e o servidor precisa provar que ele é verdadeiro. Isso se resolve com *message franking* (um compromisso criptográfico enviado junto com cada mensagem, que o servidor guarda sem conseguir ler).
- **Alerta de golpe** (Pix, link, "me chama no WhatsApp"). Precisa rodar no aparelho de quem recebe. As regras de `server/src/scam.js` são simples e podem ir para o navegador.
- **Golpe em massa** (mesmo pedido de dinheiro para 3+ pessoas). Sem ver o texto, o servidor só tem sinais indiretos: contas novas abrindo muitas conversas e denúncias. Perde-se parte dessa detecção.

Além disso: guardar chaves num PWA (IndexedDB) é frágil, e usar em mais de um aparelho exige backup de chave.

**Como fazer:** protocolo padrão, nunca um caseiro. [MLS (RFC 9420)](https://www.rfc-editor.org/rfc/rfc9420) via OpenMLS compilado para WebAssembly, ou o protocolo do Signal via libsignal (AGPL, compatível com a licença do servidor). Conversa do Laço é sempre de duas pessoas, então o protocolo do Signal basta.

**Quando:** junto com o app nativo (item 3), onde guardar chave é seguro, e depois de refazer denúncia e alerta de golpe como acima.

## 2. Pareamento global estilo Gale-Shapley

**Hoje:** cada pessoa recebe até 10 sugestões por dia, ranqueadas para ela (respostas em comum, intenção, distância, quem já curtiu você) com filtro dos dois lados e teto de exposição: cada perfil aparece no máximo algumas vezes por dia, somando todo mundo. Os pesos são públicos em `/api/instancia/algoritmo`.

**Por que não agora:** pareamento estável só ajuda quando há muita gente competindo pelos mesmos perfis, e só funciona bem com preferências que o app ainda não tem (precisa de semanas de curtidas e "agora não" para inferir uma ordem por pessoa). Com poucas pessoas por cidade, o teto de exposição já resolve o problema principal (os perfis mais populares sendo mostrados para todo mundo).

**Como fazer:** um trabalho noturno por cidade, na variante "hospitais e residentes" do algoritmo (cada pessoa tem capacidade igual ao número de sugestões do dia). Preferências vêm da pontuação atual mais o histórico de curtidas. O resultado vira a lista de sugestões do dia seguinte, e o "por que você está vendo isso" continua valendo. Medir antes e depois com os números de `/api/instancia/numeros` (conversas iniciadas, encontros que aconteceram).

**Quando:** quando alguma cidade tiver por volta de mil pessoas ativas por dia.

## 3. App nativo

**Hoje:** o Laço é um PWA. Instala na tela inicial, funciona em celular de entrada e não depende de loja.

**Por que não agora:** publicar custa dinheiro (Google Play: taxa única de US$ 25; Apple: US$ 99 por ano) e exige conta de desenvolvedor no nome de alguém. O PWA já cobre o essencial; o que falta são notificações push confiáveis e guardar chaves com segurança (para o item 1).

**Como fazer, do mais barato ao mais caro:**

1. **Web Push no próprio PWA.** Funciona no Android e no iPhone (iOS 16.4 ou mais novo, com o app instalado na tela inicial). Não precisa de loja nem de provedor pago: o servidor assina as notificações com chaves VAPID.
2. **Android via Trusted Web Activity**: o mesmo PWA empacotado para a Play Store, sem reescrever nada.
3. **Capacitor** reaproveitando o código de `web/`, quando precisar de recurso nativo (chaves no Keystore/Keychain, SMS lido automaticamente).

**Quando:** o passo 1 pode entrar a qualquer momento. Os passos 2 e 3 dependem de decidir quem paga e em nome de quem fica a conta da loja.

## Outros pendentes menores

- **Alerta do plano de encontro por SMS ou WhatsApp.** Hoje vai por e-mail e aparece na página do link. Mandar mensagem direto ao contato exige provedor pago; o envio de SMS já é plugável (`server/src/sms.js`).
- **Mais de um servidor.** As fotos já podem ir para S3/MinIO, mas o tempo real (`server/src/realtime.js`) vive na memória de um processo. Precisa trocar por LISTEN/NOTIFY do Postgres.
- **QR code do Pix.** O copia e cola funciona em todos os bancos; o QR precisa de uma biblioteca nova ou de um gerador próprio.
- **Teste com leitor de tela de verdade** (TalkBack e VoiceOver) e revisão jurídica dos textos de privacidade e termos.
