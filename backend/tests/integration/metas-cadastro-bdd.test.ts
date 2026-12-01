import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { createMembership, createOrganization, createUser } from '../factories/index.js';
import { createAuthorizationHeader } from '../helpers/auth.js';

describe('cadastrar meta de arrecadação (US25, BDD)', () => {
  it('Cenário 1 - meta válida é gravada e aparece na consulta com 0% de progresso', async () => {
    // Dado que o tesoureiro está na organização selecionada
    const tesoureiro = await createUser();
    const organization = await createOrganization();
    await createMembership({
      userId: tesoureiro.id,
      organizationId: organization.id,
      role: 'TESOUREIRO',
    });
    const authorization = createAuthorizationHeader(tesoureiro);

    // Quando cadastra a meta "Formatura 2027" com valor-alvo R$ 20.000,00.
    // O prazo do BDD é 30/06/2027; aqui usa-se uma data distante para o teste não
    // depender de quando roda (o cadastro recusa prazo que já passou).
    const cadastro = await request(createApp())
      .post('/metas')
      .set('Authorization', authorization)
      .send({ descricao: 'Formatura 2027', valorAlvo: '20000.00', prazo: '2999-06-30' });

    // Então a meta é gravada
    expect(cadastro.status).toBe(201);
    expect(cadastro.body).toMatchObject({
      descricao: 'Formatura 2027',
      valorAlvo: '20000.00',
      prazo: '2999-06-30',
    });

    // E aparece na consulta de metas com 0% de progresso
    const consulta = await request(createApp()).get('/metas').set('Authorization', authorization);
    expect(consulta.status).toBe(200);
    expect(consulta.body.dados).toEqual([
      {
        id: cadastro.body.id,
        descricao: 'Formatura 2027',
        valorAlvo: '20000.00',
        prazo: '2999-06-30',
        valorArrecadado: '0.00',
        percentual: 0,
        situacao: 'EM_ANDAMENTO',
        situacaoDescricao: 'Em andamento',
      },
    ]);
  });
});
