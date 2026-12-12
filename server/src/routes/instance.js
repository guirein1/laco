// SPDX-License-Identifier: AGPL-3.0-or-later
// Ficha pública da instância e algoritmo publicado: visíveis antes do cadastro.
import { config } from '../config.js';
import { publicAlgorithm } from '../matching.js';
import { instanceNumbers } from '../metrics.js';
import { RETENTION, TERMS_VERSION } from '../privacy.js';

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
  }));
  app.get('/instancia/algoritmo', async () => publicAlgorithm());
  app.get('/instancia/numeros', async () => instanceNumbers(app.db));
}
