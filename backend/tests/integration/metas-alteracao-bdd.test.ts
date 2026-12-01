import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import {
  createCategory,
  createGoal,
  createMembership,
  createOrganization,
  createTransaction,
  createUser,
} from '../factories/index.js';
import { createAuthorizationHeader } from '../helpers/auth.js';

describe('alterar meta de arrecadação (US26, BDD)', () => {
  it('Cenário 1 - alterar o valor-alvo recalcula o progresso para 20%', async () => {
    // Dado que a meta "Formatura 2027" tem valor-alvo R$ 20.000,00 e R$ 5.000,00 arrecadados
    const tesoureiro = await createUser();
    const organization = await createOrganization();
    await createMembership({
      userId: tesoureiro.id,
      organizationId: organization.id,
      role: 'TESOUREIRO',
    });
    const authorization = createAuthorizationHeader(tesoureiro);
    const meta = await createGoal({
      organizationId: organization.id,
      description: 'Formatura 2027',
      targetAmount: new Prisma.Decimal('20000.00'),
      deadline: new Date('2999-06-30T00:00:00.000Z'),
      createdAt: new Date('2019-12-01T12:00:00.000Z'),
    });
    const categoria = await createCategory({
      organizationId: organization.id,
      name: 'Mensalidades',
      type: 'ENTRADA',
    });
    await createTransaction({
      organizationId: organization.id,
      userId: tesoureiro.id,
      categoryId: categoria.id,
      type: 'ENTRADA',
      amount: '5000.00',
      date: new Date('2026-09-10T00:00:00.000Z'),
    });
    const antes = await request(createApp()).get('/metas').set('Authorization', authorization);
    expect(antes.body.dados[0]).toMatchObject({ valorArrecadado: '5000.00', percentual: 25 });

    // Quando o tesoureiro altera o valor-alvo para R$ 25.000,00
    const alteracao = await request(createApp())
      .put(`/metas/${meta.id}`)
      .set('Authorization', authorization)
      .send({ valorAlvo: '25000.00' });
    expect(alteracao.status).toBe(200);
    expect(alteracao.body).toMatchObject({ id: meta.id.toString(), valorAlvo: '25000.00' });

    // Então o progresso passa a ser recalculado como 20%
    const depois = await request(createApp()).get('/metas').set('Authorization', authorization);
    expect(depois.body.dados).toEqual([
      expect.objectContaining({
        id: meta.id.toString(),
        descricao: 'Formatura 2027',
        valorAlvo: '25000.00',
        valorArrecadado: '5000.00',
        percentual: 20,
      }),
    ]);
  });
});
