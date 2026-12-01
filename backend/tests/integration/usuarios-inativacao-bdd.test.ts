import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { prisma } from '../../src/database/client.js';
import {
  createCategory,
  createMembership,
  createOrganization,
  createTransaction,
  createUser,
} from '../factories/index.js';
import { createAuthorizationHeader } from '../helpers/auth.js';

describe('inativar usuário (US05, BDD)', () => {
  it('Cenário 1 - Maria inativada não faz login e seus lançamentos continuam no extrato', async () => {
    // Dado que Maria é usuária ativa com lançamentos registrados
    const administrador = await createUser();
    const organization = await createOrganization();
    await createMembership({
      userId: administrador.id,
      organizationId: organization.id,
      role: 'TESOUREIRO',
    });
    const senha = 'senha-segura';
    const maria = await createUser({
      name: 'Maria',
      email: 'maria@example.test',
      passwordHash: await bcrypt.hash(senha, 10),
    });
    await createMembership({
      userId: maria.id,
      organizationId: organization.id,
      role: 'CONSULTOR',
    });
    const categoria = await createCategory({
      organizationId: organization.id,
      name: 'Mensalidades',
      type: 'ENTRADA',
    });
    const lancamento = await createTransaction({
      organizationId: organization.id,
      userId: maria.id,
      categoryId: categoria.id,
      amount: '80.00',
      date: new Date('2026-09-10T00:00:00.000Z'),
      description: 'Mensalidade de Maria',
    });
    const loginAntes = await request(createApp())
      .post('/auth/login')
      .send({ email: maria.email, password: senha });
    expect(loginAntes.status).toBe(200);

    // Quando o administrador a inativa
    const inativacao = await request(createApp())
      .delete(`/users/${maria.id}`)
      .set('Authorization', createAuthorizationHeader(administrador));
    expect(inativacao.status).toBe(200);
    expect(inativacao.body.active).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: maria.id } })).active).toBe(false);

    // Então Maria não consegue mais fazer login
    const loginDepois = await request(createApp())
      .post('/auth/login')
      .send({ email: maria.email, password: senha });
    expect(loginDepois.status).toBe(403);

    // E seus lançamentos continuam visíveis no extrato
    const extrato = await request(createApp())
      .get('/extrato')
      .query({ dataInicio: '2026-09-01', dataFim: '2026-09-30' })
      .set('Authorization', createAuthorizationHeader(administrador));
    expect(extrato.status).toBe(200);
    expect(extrato.body.linhas).toEqual([
      expect.objectContaining({
        id: lancamento.id.toString(),
        descricao: 'Mensalidade de Maria',
        valor: '80.00',
        status: 'ATIVO',
      }),
    ]);
    expect(extrato.body.saldoFinal).toBe('80.00');
  });
});
