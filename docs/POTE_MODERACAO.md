# Pote de moderação

Moderadores da comunidade decidem denúncias e fotos. Cada caso vai para duas pessoas sorteadas que votam sem ver o voto da outra, e a decisão só vale quando as duas concordam. Uma parte pública da receita da instância, depois dos custos, pode virar um pote mensal dividido por volume com retorno decrescente vezes precisão, com teto individual.

O pote é um complemento, não uma renda. Por enquanto a moderação comunitária é **voluntária**: o servidor calcula e publica o pote como simulação e não paga ninguém. Pagamento real só depois de parecer de advogado e contador sobre a forma jurídica (voluntariado, cooperativa de trabalho ou autônomo por MEI/RPA).

## Implementação

| Fase | O que entra | Estado |
| --- | --- | --- |
| 1 | Candidatura, aprovação (gestor, indicação de dois moderadores ou entrevista) e níveis de confiança | Feita |
| 2 | Dupla checagem cega com sorteio, desempate por nível 3 e casos de gabarito | Feita |
| 3 | Limites de tempo e pausa | A fazer |
| 4 | Cálculo do pote e painel público das contas, sem pagamento | A fazer |

## Candidatura e níveis

- Pode se candidatar quem tem conta ativa, perfil completo, idade confirmada, conta com pelo menos `MOD_CONTA_MIN_DIAS` dias (padrão 90) e nenhuma denúncia procedente.
- Aprovação por um destes caminhos: o gestor da instância aprova; dois moderadores de nível 2 ou mais apoiam por indicação; ou dois moderadores de nível 3 apoiam depois de uma entrevista. Ninguém decide a própria candidatura.
- Níveis: 1 aprendiz, 2 moderador, 3 confiança máxima. O gestor (`is_admin`) conta como nível 3.
- Nível 3 exige o termo de confidencialidade assinado no painel. Documentos de identidade nunca vão para a fila comunitária.
- O gestor muda o nível com motivo registrado. Remover com banimento impede nova candidatura.
- Toda candidatura, apoio, aprovação, recusa e mudança de nível vai para o registro de decisões.

## Dupla checagem e gabarito

- `GET /api/moderacao/caso` entrega um caso por vez, sorteado entre os 5 mais urgentes que a pessoa pode ver. Ninguém escolhe caso, e o voto do par nunca aparece.
- Nível mínimo por motivo: aprendiz vê perfil falso e "outro"; nível 2 vê golpe, assédio, nudez, conteúdo sexual e violência; menor de idade só nível 3. Aprendiz só faz par com nível 2 ou mais.
- Votos: manter, remover foto, suspender, escalar ou "conheço a pessoa" (impedido, não conta e libera o caso). Dois votos iguais decidem; discordância ou escalar vai para desempate de um nível 3 fora do par.
- Conflito de interesse: o sorteio exclui a mesma cidade, quem curtiu, deu match, denunciou ou foi denunciado pela pessoa, e o mesmo par mais de 3 vezes em 7 dias.
- Quem modera vê a foto do caso só enquanto o caso está aberto com ela.
- Gabarito: o gestor ou um nível 3 transforma um caso decidido em gabarito (cópia sem nomes; casos com foto ficam de fora). `MOD_GABARITO_TAXA` (padrão 8%) dos casos entregues são gabarito, com a mesma cara de um caso real.
- Treino: quem entra resolve `MOD_TREINO_CASOS` gabaritos (padrão 30, ou todos se houver menos) e precisa acertar 90%. Errou, recomeça.
- Precisão = acertos em gabarito e decisões mantidas em recurso. Recurso aceito conta como erro para quem votou pela suspensão. Desempate perdido não conta.
- Aprendiz sobe para nível 2 sozinho com `MOD_PROMOCAO_CASOS` decisões (padrão 500), pelo menos 20 julgadas e precisão de 92%.
- O gestor continua decidindo direto na fila antiga quando precisar; a primeira decisão vale.

## Regras que valem para as próximas fases

- Limites padrão: 45 minutos seguidos, 2 horas ou 120 casos por dia, 8 horas e 5 dias por semana, 30 casos de nudez por dia. Ao bater o limite, a fila para de entregar casos.
- Pote: `P = f × (receita − custos − reserva)`, pontos `S = √volume × precisão²`, parte `min(P × S / ΣS, teto)`. Precisão abaixo de 80% não participa. Sobra do teto volta para a reserva.
- Em instâncias self-host o pote vem desligado, e quem paga e responde por vínculo, impostos e LGPD é o gestor da instância.
