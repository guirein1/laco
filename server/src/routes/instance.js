// SPDX-License-Identifier: AGPL-3.0-or-later
// Ficha pública da instância e algoritmo publicado: visíveis antes do cadastro.
import { config } from '../config.js';
import { publicAlgorithm } from '../matching.js';
import { instanceNumbers } from '../metrics.js';
import { pixCopiaECola } from '../pix.js';
import { computePot, currentMonth, monthOf, publicPot } from '../pot.js';
import { RETENTION, TERMS_VERSION } from '../privacy.js';

function apoio() {
  const { pixKey: key, pixName: name, pixCity: city } = config.instance;
  if (!key) return null;
  return {
    pix: { chave: key, recebedor: name || null, copia_e_cola: pixCopiaECola({ key, name, city }) },
    regra: 'Apoiar é voluntário e não muda nada no app: nem no seu perfil, nem nas sugestões, nem nos limites. O servidor não sabe quem apoiou.',
  };
}

export default async function instanceRoutes(app) {
  app.get('/instancia', async () => ({
    nome: config.instance.name,
    administracao: config.instance.admin,
    onde_ficam_os_dados: config.instance.dataLocation,
    regras: config.instance.rulesUrl || null,
    controlador: config.instance.controller,
    encarregado: { nome: config.instance.dpoName, email: config.instance.dpoEmail || null },
    versao_termos: TERMS_VERSION,
    retencao: RETENTION,
    codigo_fonte: config.instance.sourceUrl || null,
    licenca: 'AGPL-3.0-or-later',
    versao_algoritmo: publicAlgorithm().versao,
    apoio: apoio(),
  }));
  app.get('/instancia/algoritmo', async () => publicAlgorithm());
  app.get('/instancia/numeros', async () => instanceNumbers(app.db));
  // Contas da instância e pote de moderação, abertos sem login
  app.get('/instancia/pote', async (req) => publicPot(await computePot(app.db, monthOf(req.query.mes) || currentMonth())));
}
