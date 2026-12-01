import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/database/client.js';
import { createMembership, createOrganization, createUser } from '../factories/index.js';
import { createAuthorizationHeader } from '../helpers/auth.js';

async function setup() {
  const owner = await createUser();
  const organization = await createOrganization();
  await createMembership({ userId: owner.id, organizationId: organization.id, role: 'TESOUREIRO' });
  return { organization, authorization: createAuthorizationHeader(owner) };
}

describe('alteração e inativação de usuários', () => {
  it('altera nome e e-mail com validação e mantém o e-mail único sem diferenciar caixa', async () => {
    const ctx = await setup();
    const user = await createUser();
    await createMembership({
      userId: user.id,
      organizationId: ctx.organization.id,
      role: 'CONSULTOR',
    });
    const conflict = await createUser({ email: 'ocupado@example.test' });
    await createMembership({
      userId: conflict.id,
      organizationId: ctx.organization.id,
      role: 'CONSULTOR',
    });
    const changed = await request(createApp())
      .put(`/users/${user.id}`)
      .set('Authorization', ctx.authorization)
      .send({ name: '  Nome atualizado  ', email: 'novo@example.test' });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ name: 'Nome atualizado', email: 'novo@example.test' });
    const duplicate = await request(createApp())
      .put(`/users/${user.id}`)
      .set('Authorization', ctx.authorization)
      .send({ email: 'OCUPADO@example.test' });
    expect(duplicate.status).toBe(400);
    const invalid = await request(createApp())
      .put(`/users/${user.id}`)
      .set('Authorization', ctx.authorization)
      .send({ name: ' ' });
    expect(invalid.status).toBe(400);
  });

  it('recusa a alteração sem nenhum campo e não mexe na conta', async () => {
    const ctx = await setup();
    const user = await createUser({ name: 'Maria Souza', email: 'maria@example.test' });
    await createMembership({
      userId: user.id,
      organizationId: ctx.organization.id,
      role: 'CONSULTOR',
    });

    const vazio = await request(createApp())
      .put(`/users/${user.id}`)
      .set('Authorization', ctx.authorization)
      .send({});
    const chaveDesconhecida = await request(createApp())
      .put(`/users/${user.id}`)
      .set('Authorization', ctx.authorization)
      .send({ nome: 'Outro nome' });

    expect(vazio.status).toBe(400);
    expect(vazio.body).toEqual({
      erro: 'Dados inválidos',
      campos: { requisicao: 'Informe ao menos um campo para alterar' },
    });
    // Com uma chave desconhecida, a resposta continua apontando a chave, e nao a falta de campo.
    expect(chaveDesconhecida.status).toBe(400);
    expect(chaveDesconhecida.body).toEqual({
      erro: 'Dados inválidos',
      campos: { requisicao: 'Chave inválida: "nome"' },
    });
    const salvo = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(salvo).toMatchObject({ name: 'Maria Souza', email: 'maria@example.test', active: true });
  });

  it('inativa a conta preservando vínculo e histórico e bloqueia login e sessão existente', async () => {
    const ctx = await setup();
    const password = 'senha-segura';
    const user = await createUser({
      email: 'inativado@example.test',
      passwordHash: await bcrypt.hash(password, 10),
    });
    const membership = await createMembership({
      userId: user.id,
      organizationId: ctx.organization.id,
      role: 'CONSULTOR',
    });
    const login = await request(createApp())
      .post('/auth/login')
      .send({ email: user.email, password });
    expect(login.status).toBe(200);
    const deactivated = await request(createApp())
      .delete(`/users/${user.id}`)
      .set('Authorization', ctx.authorization);
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.active).toBe(false);
    expect(
      (await prisma.membership.findUniqueOrThrow({ where: { id: membership.id } })).active,
    ).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).active).toBe(false);
    const members = await request(createApp())
      .get(`/organizacoes/${ctx.organization.id}/membros`)
      .set('Authorization', ctx.authorization);
    expect(
      members.body.dados.find((item: { id: string }) => item.id === membership.id.toString()),
    ).toMatchObject({ ativo: true, usuario: { id: user.id.toString(), ativo: false } });
    expect(
      (await request(createApp()).post('/auth/login').send({ email: user.email, password })).status,
    ).toBe(403);
    expect(
      (await request(createApp()).get('/users').set('Authorization', `Bearer ${login.body.token}`))
        .status,
    ).toBe(403);
  });

  it('não deixa o tesoureiro inativar a própria conta pela exclusão', async () => {
    const owner = await createUser();
    const organization = await createOrganization();
    await createMembership({
      userId: owner.id,
      organizationId: organization.id,
      role: 'TESOUREIRO',
    });

    const response = await request(createApp())
      .delete(`/users/${owner.id}`)
      .set('Authorization', createAuthorizationHeader(owner));

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ erro: 'O usuário não pode inativar a própria conta' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).active).toBe(true);
  });

  it('não inativa pela exclusão a conta de quem tem vínculo ativo em outra organização', async () => {
    const ctx = await setup();
    const other = await createOrganization();
    const user = await createUser();
    await createMembership({
      userId: user.id,
      organizationId: ctx.organization.id,
      role: 'CONSULTOR',
    });
    await createMembership({ userId: user.id, organizationId: other.id, role: 'TESOUREIRO' });

    const response = await request(createApp())
      .delete(`/users/${user.id}`)
      .set('Authorization', ctx.authorization);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      erro: 'Os dados da conta de quem participa de outra organização só podem ser alterados pelo próprio usuário',
    });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).active).toBe(true);
  });
});
