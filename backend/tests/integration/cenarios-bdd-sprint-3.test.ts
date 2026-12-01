import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { prisma } from '../../src/database/client.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import {
  createCategory,
  createGoal,
  createMembership,
  createOrganization,
  createReceipt,
  createTransaction,
  createUser,
} from '../factories/index.js';
import { createAuthorizationHeader } from '../helpers/auth.js';

// Cenários de aceitação da Sprint 3, um por critério cadastrado no OpenProject (CA-F03-05 a
// CA-F25-04). Cada teste segue Dado / Quando / Então e leva o ID do critério no nome.

const FUTURE_DEADLINE = new Date('2999-12-31T00:00:00.000Z');
const PAST_DEADLINE = new Date('2020-12-31T00:00:00.000Z');
const GOAL_CREATED_AT = new Date('2019-12-01T12:00:00.000Z');

async function tesouraria() {
  const tesoureiro = await createUser({ name: 'Tesoureira Ana', email: 'ana@atletica.org' });
  const organizacao = await createOrganization({ name: 'Atlética TSI' });
  await createMembership({
    userId: tesoureiro.id,
    organizationId: organizacao.id,
    role: 'TESOUREIRO',
  });
  const categoria = await createCategory({
    organizationId: organizacao.id,
    type: 'ENTRADA',
    name: 'Mensalidades',
  });
  return {
    tesoureiro,
    organizacao,
    categoria,
    authorization: createAuthorizationHeader(tesoureiro),
  };
}

type Tesouraria = Awaited<ReturnType<typeof tesouraria>>;

async function membro(
  ctx: Tesouraria,
  dados: { name: string; email: string; passwordHash?: string; active?: boolean },
) {
  const usuario = await createUser(dados);
  const vinculo = await createMembership({
    userId: usuario.id,
    organizationId: ctx.organizacao.id,
    role: 'CONSULTOR',
  });
  return { usuario, vinculo };
}

function lancamento(ctx: Tesouraria, userId: bigint, overrides: object = {}) {
  return createTransaction({
    organizationId: ctx.organizacao.id,
    userId,
    categoryId: ctx.categoria.id,
    date: new Date('2026-09-10T00:00:00.000Z'),
    ...overrides,
  });
}

function api() {
  return request(createApp());
}

function idsDosLancamentos(ctx: Tesouraria) {
  return api()
    .get('/lancamentos')
    .query({ dataInicio: '2026-09-01', dataFim: '2026-09-30' })
    .set('Authorization', ctx.authorization)
    .then((response) => response.body.dados.map((item: { id: string }) => item.id));
}

describe('US04 - Alterar usuário (cenários BDD)', () => {
  it('CA-F03-05: dado um membro da organização, quando o tesoureiro busca pelo nome e abre o cadastro, então recebe os dados desse usuário', async () => {
    const ctx = await tesouraria();
    const { usuario } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });

    const busca = await api()
      .get('/users')
      .query({ busca: 'bruno' })
      .set('Authorization', ctx.authorization);
    const selecionado = await api()
      .get(`/users/${busca.body[0].id}`)
      .set('Authorization', ctx.authorization);

    expect(busca.body).toHaveLength(1);
    expect(selecionado.status).toBe(200);
    expect(selecionado.body).toMatchObject({
      id: usuario.id.toString(),
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
    });
  });

  it('CA-F03-06: dado um usuário selecionado, quando o tesoureiro envia nome ou e-mail inválido, então a alteração é recusada e o cadastro não muda', async () => {
    const ctx = await tesouraria();
    const { usuario } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });

    const nomeVazio = await api()
      .put(`/users/${usuario.id}`)
      .set('Authorization', ctx.authorization)
      .send({ name: '   ' });
    const emailInvalido = await api()
      .put(`/users/${usuario.id}`)
      .set('Authorization', ctx.authorization)
      .send({ email: 'bruno-sem-arroba' });
    const nomeLongo = await api()
      .put(`/users/${usuario.id}`)
      .set('Authorization', ctx.authorization)
      .send({ name: 'B'.repeat(151) });

    expect([nomeVazio.status, emailInvalido.status, nomeLongo.status]).toEqual([400, 400, 400]);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: usuario.id } })).toMatchObject({
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
    });
  });

  it('CA-F03-07: dado um e-mail já usado por outra conta, quando o tesoureiro tenta usá-lo com outra caixa de letras, então a alteração é recusada', async () => {
    const ctx = await tesouraria();
    const { usuario } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });
    await membro(ctx, { name: 'Carla Melo', email: 'carla@atletica.org' });

    const response = await api()
      .put(`/users/${usuario.id}`)
      .set('Authorization', ctx.authorization)
      .send({ email: 'CARLA@atletica.org' });

    expect(response.status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: usuario.id } })).email).toBe(
      'bruno@atletica.org',
    );
  });

  it('CA-F03-08: dado um usuário selecionado, quando o tesoureiro salva nome e e-mail válidos, então a alteração fica gravada e aparece na listagem', async () => {
    const ctx = await tesouraria();
    const { usuario } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });

    const response = await api()
      .put(`/users/${usuario.id}`)
      .set('Authorization', ctx.authorization)
      .send({ name: 'Bruno Costa Lima', email: 'bruno.lima@atletica.org' });
    const listagem = await api()
      .get('/users')
      .query({ busca: 'bruno' })
      .set('Authorization', ctx.authorization);

    expect(response.status).toBe(200);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: usuario.id } })).toMatchObject({
      name: 'Bruno Costa Lima',
      email: 'bruno.lima@atletica.org',
    });
    expect(listagem.body).toEqual([
      expect.objectContaining({ name: 'Bruno Costa Lima', email: 'bruno.lima@atletica.org' }),
    ]);
  });
});

describe('US05 - Inativar usuário (cenários BDD)', () => {
  it('CA-F03-09: dado um usuário ativo da organização, quando o tesoureiro confirma a inativação, então a API conclui a operação', async () => {
    const ctx = await tesouraria();
    const { usuario } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });

    const response = await api()
      .delete(`/users/${usuario.id}`)
      .set('Authorization', ctx.authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: usuario.id.toString(), active: false });
  });

  it('CA-F03-10: dado um usuário inativado, quando o tesoureiro consulta usuários e membros, então ele aparece como inativo', async () => {
    const ctx = await tesouraria();
    const { usuario, vinculo } = await membro(ctx, {
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
    });
    await api().delete(`/users/${usuario.id}`).set('Authorization', ctx.authorization);

    const usuarios = await api()
      .get('/users')
      .query({ busca: 'bruno' })
      .set('Authorization', ctx.authorization);
    const membros = await api()
      .get(`/organizacoes/${ctx.organizacao.id}/membros`)
      .set('Authorization', ctx.authorization);

    expect(usuarios.body).toEqual([expect.objectContaining({ active: false })]);
    expect(
      membros.body.dados.find((item: { id: string }) => item.id === vinculo.id.toString()),
    ).toMatchObject({ usuario: { id: usuario.id.toString(), ativo: false } });
  });

  it('CA-F03-11: dado um usuário inativado, quando ele tenta entrar ou usar um token antigo, então o acesso é negado', async () => {
    const ctx = await tesouraria();
    const senha = 'senha-do-bruno';
    const { usuario } = await membro(ctx, {
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
      passwordHash: await bcrypt.hash(senha, 10),
    });
    const antes = await api().post('/auth/login').send({ email: usuario.email, password: senha });
    await api().delete(`/users/${usuario.id}`).set('Authorization', ctx.authorization);

    const login = await api().post('/auth/login').send({ email: usuario.email, password: senha });
    const tokenAntigo = await api()
      .get('/lancamentos')
      .set('Authorization', `Bearer ${antes.body.token}`);

    expect(antes.status).toBe(200);
    expect(login.status).toBe(403);
    expect(login.body.token).toBeUndefined();
    expect(tokenAntigo.status).toBe(403);
  });

  it('CA-F03-12: dado um usuário com vínculo e lançamentos, quando ele é inativado, então o vínculo e os lançamentos continuam registrados', async () => {
    const ctx = await tesouraria();
    const { usuario, vinculo } = await membro(ctx, {
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
    });
    const registro = await lancamento(ctx, usuario.id, { description: 'Mensalidade do Bruno' });

    await api().delete(`/users/${usuario.id}`).set('Authorization', ctx.authorization);

    expect((await prisma.membership.findUniqueOrThrow({ where: { id: vinculo.id } })).active).toBe(
      true,
    );
    expect(await prisma.transaction.findUnique({ where: { id: registro.id } })).not.toBeNull();
    expect(await idsDosLancamentos(ctx)).toContain(registro.id.toString());
  });
});

describe('US06 - Listar e buscar usuários (cenários BDD)', () => {
  it('CA-F04-01: dado uma organização com membros, quando o tesoureiro abre a consulta sem busca, então todos os usuários vinculados aparecem', async () => {
    const ctx = await tesouraria();
    await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });
    await membro(ctx, { name: 'Carla Melo', email: 'carla@atletica.org' });
    const outra = await createOrganization();
    const estranho = await createUser({ name: 'Diego Fora', email: 'diego@outra.org' });
    await createMembership({ userId: estranho.id, organizationId: outra.id });

    const response = await api().get('/users').set('Authorization', ctx.authorization);

    expect(response.status).toBe(200);
    expect(response.body.map((item: { email: string }) => item.email).sort()).toEqual([
      'ana@atletica.org',
      'bruno@atletica.org',
      'carla@atletica.org',
    ]);
  });

  it('CA-F04-02: dado membros com nomes e e-mails diferentes, quando o tesoureiro busca um trecho, então encontra pelo nome ou pelo e-mail sem diferenciar maiúsculas', async () => {
    const ctx = await tesouraria();
    await membro(ctx, { name: 'Maria Souza', email: 'souza@atletica.org' });
    await membro(ctx, { name: 'João Lima', email: 'joao@maria.org' });
    await membro(ctx, { name: 'Pedro Alves', email: 'pedro@atletica.org' });

    const response = await api()
      .get('/users')
      .query({ busca: 'MARIA' })
      .set('Authorization', ctx.authorization);

    expect(response.body.map((item: { name: string }) => item.name).sort()).toEqual([
      'João Lima',
      'Maria Souza',
    ]);
  });

  it('CA-F04-03: dado um resultado de busca, quando o tesoureiro o recebe, então cada usuário traz identificação, nome, e-mail e situação, sem a senha', async () => {
    const ctx = await tesouraria();
    await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });

    const response = await api()
      .get('/users')
      .query({ busca: 'bruno' })
      .set('Authorization', ctx.authorization);

    expect(Object.keys(response.body[0]).sort()).toEqual([
      'active',
      'createdAt',
      'email',
      'id',
      'name',
    ]);
    expect(JSON.stringify(response.body)).not.toContain('passwordHash');
  });

  it('CA-F04-04: dado um membro ativo e outro inativo, quando o tesoureiro consulta, então a situação de cada um vem explícita', async () => {
    const ctx = await tesouraria();
    await membro(ctx, { name: 'Bruno Ativo', email: 'bruno@atletica.org' });
    await membro(ctx, { name: 'Carla Inativa', email: 'carla@atletica.org', active: false });

    const response = await api()
      .get('/users')
      .query({ busca: 'atletica' })
      .set('Authorization', ctx.authorization);
    const situacao = Object.fromEntries(
      response.body.map((item: { name: string; active: boolean }) => [item.name, item.active]),
    );

    expect(situacao).toMatchObject({ 'Bruno Ativo': true, 'Carla Inativa': false });
  });
});

describe('US11 - Desvincular membro (cenários BDD)', () => {
  it('CA-F08-01: dado um membro ativo, quando o tesoureiro confirma a remoção, então a API conclui e devolve o vínculo inativo', async () => {
    const ctx = await tesouraria();
    const { vinculo } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });

    const response = await api()
      .delete(`/membros/${vinculo.id}`)
      .set('Authorization', ctx.authorization);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: vinculo.id.toString(), ativo: false });
  });

  it('CA-F08-02: dado um membro removido, quando o tesoureiro consulta os membros, então ele não aparece mais como vínculo ativo', async () => {
    const ctx = await tesouraria();
    const { vinculo } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });
    await api().delete(`/membros/${vinculo.id}`).set('Authorization', ctx.authorization);

    const membros = await api()
      .get(`/organizacoes/${ctx.organizacao.id}/membros`)
      .set('Authorization', ctx.authorization);

    expect((await prisma.membership.findUniqueOrThrow({ where: { id: vinculo.id } })).active).toBe(
      false,
    );
    expect(membros.body.dados.map((item: { id: string }) => item.id)).not.toContain(
      vinculo.id.toString(),
    );
  });

  it('CA-F08-03: dado um membro removido que ainda tem token, quando ele acessa a organização, então o acesso é negado', async () => {
    const ctx = await tesouraria();
    const { usuario, vinculo } = await membro(ctx, {
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
    });
    const authorization = createAuthorizationHeader(usuario);
    const antes = await api().get('/metas').set('Authorization', authorization);

    await api().delete(`/membros/${vinculo.id}`).set('Authorization', ctx.authorization);
    const depois = await api().get('/metas').set('Authorization', authorization);

    expect(antes.status).toBe(200);
    expect(depois.status).toBe(403);
  });

  it('CA-F08-04: dado um membro com lançamentos, quando ele é removido, então os lançamentos e a conta dele continuam registrados', async () => {
    const ctx = await tesouraria();
    const { usuario, vinculo } = await membro(ctx, {
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
    });
    const registro = await lancamento(ctx, usuario.id, { description: 'Mensalidade do Bruno' });

    await api().delete(`/membros/${vinculo.id}`).set('Authorization', ctx.authorization);

    expect(await idsDosLancamentos(ctx)).toContain(registro.id.toString());
    expect((await prisma.user.findUniqueOrThrow({ where: { id: usuario.id } })).active).toBe(true);
  });
});

const META = { descricao: 'Formatura 2027', valorAlvo: '15000.00', prazo: '2999-12-31' };

describe('US25 - Cadastrar meta (cenários BDD)', () => {
  it('CA-F20-01: dado um tesoureiro, quando ele cadastra descrição, valor-alvo e prazo, então a meta é criada com esses três dados', async () => {
    const ctx = await tesouraria();

    const response = await api().post('/metas').set('Authorization', ctx.authorization).send(META);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject(META);
  });

  it('CA-F20-02: dado um cadastro com valor-alvo ou prazo inválido, quando o tesoureiro envia, então a meta não é criada', async () => {
    const ctx = await tesouraria();
    const invalidos = [
      { ...META, valorAlvo: '0' },
      { ...META, valorAlvo: '-10.00' },
      { ...META, valorAlvo: 'abc' },
      { ...META, prazo: '2026-02-30' },
      { ...META, prazo: '31/12/2999' },
      { descricao: META.descricao },
    ];

    const respostas = await Promise.all(
      invalidos.map((corpo) =>
        api().post('/metas').set('Authorization', ctx.authorization).send(corpo),
      ),
    );

    expect(respostas.map((response) => response.status)).toEqual(invalidos.map(() => 400));
    expect(await prisma.goal.count({ where: { organizationId: ctx.organizacao.id } })).toBe(0);
  });

  it('CA-F20-03: dado um tesoureiro de duas organizações, quando ele cadastra com a organização B selecionada, então a meta pertence só a B', async () => {
    const ctx = await tesouraria();
    const organizacaoB = await createOrganization({ name: 'Comissão de Formatura' });
    await createMembership({ userId: ctx.tesoureiro.id, organizationId: organizacaoB.id });

    const criada = await api()
      .post('/metas')
      .set('Authorization', ctx.authorization)
      .set('X-Organization-Id', organizacaoB.id.toString())
      .send(META);
    const listaA = await api()
      .get('/metas')
      .set('Authorization', ctx.authorization)
      .set('X-Organization-Id', ctx.organizacao.id.toString());

    expect(criada.status).toBe(201);
    expect(
      (await prisma.goal.findUniqueOrThrow({ where: { id: BigInt(criada.body.id) } }))
        .organizationId,
    ).toBe(organizacaoB.id);
    expect(listaA.body.dados).toEqual([]);
  });

  it('CA-F20-04: dado um cadastro válido, quando a meta é criada, então ela fica gravada e aparece na consulta de metas', async () => {
    const ctx = await tesouraria();

    const criada = await api().post('/metas').set('Authorization', ctx.authorization).send(META);
    const lista = await api().get('/metas').set('Authorization', ctx.authorization);

    expect(await prisma.goal.findUnique({ where: { id: BigInt(criada.body.id) } })).not.toBeNull();
    expect(lista.body.dados).toEqual([expect.objectContaining({ id: criada.body.id, ...META })]);
  });
});

describe('US26 - Alterar meta (cenários BDD)', () => {
  it('CA-F20-05: dado metas em duas organizações, quando o tesoureiro seleciona uma meta, então só consegue alterar as da organização atual', async () => {
    const ctx = await tesouraria();
    const propria = await createGoal({ organizationId: ctx.organizacao.id });
    const outra = await createOrganization();
    const alheia = await createGoal({ organizationId: outra.id });

    const lista = await api().get('/metas').set('Authorization', ctx.authorization);
    const naPropria = await api()
      .put(`/metas/${propria.id}`)
      .set('Authorization', ctx.authorization)
      .send({ descricao: 'Selecionada' });
    const naAlheia = await api()
      .put(`/metas/${alheia.id}`)
      .set('Authorization', ctx.authorization)
      .send({ descricao: 'Indevida' });

    expect(lista.body.dados.map((item: { id: string }) => item.id)).toEqual([
      propria.id.toString(),
    ]);
    expect(naPropria.status).toBe(200);
    expect(naAlheia.status).toBe(404);
  });

  it('CA-F20-06: dado uma meta cadastrada, quando o tesoureiro altera descrição, valor-alvo e prazo, então a resposta traz os três novos valores', async () => {
    const ctx = await tesouraria();
    const meta = await createGoal({ organizationId: ctx.organizacao.id });
    const novos = { descricao: 'Viagem do time', valorAlvo: '8000.00', prazo: '2999-06-30' };

    const response = await api()
      .put(`/metas/${meta.id}`)
      .set('Authorization', ctx.authorization)
      .send(novos);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject(novos);
  });

  it('CA-F20-07: dado uma meta cadastrada, quando o tesoureiro envia valores inválidos, então nada é gravado', async () => {
    const ctx = await tesouraria();
    const meta = await createGoal({
      organizationId: ctx.organizacao.id,
      description: 'Original',
      targetAmount: new Prisma.Decimal('500.00'),
    });

    const respostas = await Promise.all(
      [{ valorAlvo: '0' }, { prazo: '2026-13-01' }, { descricao: '  ' }, {}].map((corpo) =>
        api().put(`/metas/${meta.id}`).set('Authorization', ctx.authorization).send(corpo),
      ),
    );

    expect(respostas.map((response) => response.status)).toEqual([400, 400, 400, 400]);
    const gravada = await prisma.goal.findUniqueOrThrow({ where: { id: meta.id } });
    expect(gravada.description).toBe('Original');
    expect(gravada.targetAmount.toFixed(2)).toBe('500.00');
  });

  it('CA-F20-08: dado uma alteração válida, quando o tesoureiro salva, então os novos valores ficam gravados e aparecem na consulta', async () => {
    const ctx = await tesouraria();
    const meta = await createGoal({ organizationId: ctx.organizacao.id });

    await api()
      .put(`/metas/${meta.id}`)
      .set('Authorization', ctx.authorization)
      .send({ valorAlvo: '9999.99' });
    const lista = await api().get('/metas').set('Authorization', ctx.authorization);

    expect(
      (await prisma.goal.findUniqueOrThrow({ where: { id: meta.id } })).targetAmount.toFixed(2),
    ).toBe('9999.99');
    expect(lista.body.dados[0].valorAlvo).toBe('9999.99');
  });
});

describe('US27 - Consultar progresso das metas (cenários BDD)', () => {
  it('CA-F21-01: dado metas em duas organizações, quando um membro consulta, então vê só as metas da organização selecionada', async () => {
    const ctx = await tesouraria();
    await createGoal({ organizationId: ctx.organizacao.id, description: 'Da Atlética' });
    const outra = await createOrganization();
    await createGoal({ organizationId: outra.id, description: 'De outra organização' });
    const { usuario } = await membro(ctx, { name: 'Bruno Costa', email: 'bruno@atletica.org' });

    const response = await api()
      .get('/metas')
      .set('Authorization', createAuthorizationHeader(usuario));

    expect(response.status).toBe(200);
    expect(response.body.dados.map((item: { descricao: string }) => item.descricao)).toEqual([
      'Da Atlética',
    ]);
  });

  it('CA-F21-02: dado uma meta cadastrada, quando o membro consulta, então ela traz descrição, valor-alvo e prazo', async () => {
    const ctx = await tesouraria();
    await createGoal({
      organizationId: ctx.organizacao.id,
      description: 'Formatura 2027',
      targetAmount: new Prisma.Decimal('15000.00'),
      deadline: FUTURE_DEADLINE,
    });

    const response = await api().get('/metas').set('Authorization', ctx.authorization);

    expect(response.body.dados[0]).toMatchObject({
      descricao: 'Formatura 2027',
      valorAlvo: '15000.00',
      prazo: '2999-12-31',
    });
  });

  it('CA-F21-03: dado entradas, saídas e estornos no período da meta, quando o membro consulta, então o percentual considera só as entradas ativas', async () => {
    const ctx = await tesouraria();
    await createGoal({
      organizationId: ctx.organizacao.id,
      targetAmount: new Prisma.Decimal('1000.00'),
      deadline: FUTURE_DEADLINE,
      createdAt: GOAL_CREATED_AT,
    });
    const saida = await createCategory({ organizationId: ctx.organizacao.id, type: 'SAIDA' });
    await lancamento(ctx, ctx.tesoureiro.id, { amount: new Prisma.Decimal('300.00') });
    await lancamento(ctx, ctx.tesoureiro.id, { amount: new Prisma.Decimal('200.00') });
    await lancamento(ctx, ctx.tesoureiro.id, {
      amount: new Prisma.Decimal('400.00'),
      status: 'ESTORNADO',
    });
    await lancamento(ctx, ctx.tesoureiro.id, {
      categoryId: saida.id,
      type: 'SAIDA',
      amount: new Prisma.Decimal('100.00'),
    });

    const response = await api().get('/metas').set('Authorization', ctx.authorization);

    expect(response.body.dados[0]).toMatchObject({ valorArrecadado: '500.00', percentual: 50 });
  });

  it('CA-F21-04: dado metas em andamento, encerrada e atingida, quando o membro consulta, então cada uma mostra a situação por extenso', async () => {
    const ctx = await tesouraria();
    const base = { organizationId: ctx.organizacao.id, createdAt: GOAL_CREATED_AT };
    await createGoal({
      ...base,
      description: 'A em andamento',
      targetAmount: new Prisma.Decimal('100000.00'),
      deadline: FUTURE_DEADLINE,
    });
    await createGoal({
      ...base,
      description: 'B encerrada',
      targetAmount: new Prisma.Decimal('100000.00'),
      deadline: PAST_DEADLINE,
    });
    await createGoal({
      ...base,
      description: 'C atingida',
      targetAmount: new Prisma.Decimal('100.00'),
      deadline: FUTURE_DEADLINE,
    });
    await lancamento(ctx, ctx.tesoureiro.id, { amount: new Prisma.Decimal('150.00') });

    const response = await api().get('/metas').set('Authorization', ctx.authorization);
    const situacoes = Object.fromEntries(
      response.body.dados.map((item: { descricao: string; situacaoDescricao: string }) => [
        item.descricao,
        item.situacaoDescricao,
      ]),
    );

    expect(situacoes).toEqual({
      'A em andamento': 'Em andamento',
      'B encerrada': 'Prazo encerrado',
      'C atingida': 'Concluída',
    });
  });
});

describe('US31 - Exportar movimentações em CSV (cenários BDD)', () => {
  function exportar(ctx: Tesouraria, query: Record<string, string>) {
    return api()
      .get('/lancamentos/export.csv')
      .query(query)
      .set('Authorization', ctx.authorization);
  }

  it('CA-F25-01: dado lançamentos dentro e fora de um período, quando o tesoureiro exporta esse período, então só os de dentro saem; período invertido é recusado', async () => {
    const ctx = await tesouraria();
    await lancamento(ctx, ctx.tesoureiro.id, {
      description: 'DENTRO',
      date: new Date('2026-09-15T00:00:00.000Z'),
    });
    await lancamento(ctx, ctx.tesoureiro.id, {
      description: 'FORA',
      date: new Date('2026-10-15T00:00:00.000Z'),
    });

    const valido = await exportar(ctx, { dataInicio: '2026-09-01', dataFim: '2026-09-30' });
    const invertido = await exportar(ctx, { dataInicio: '2026-09-30', dataFim: '2026-09-01' });

    expect(valido.status).toBe(200);
    expect(valido.text).toContain('DENTRO');
    expect(valido.text).not.toContain('FORA');
    expect(invertido.status).toBe(400);
  });

  it('CA-F25-02: dado um lançamento com comprovante, quando o tesoureiro exporta, então a linha traz data, descrição, categoria, valor, tipo, situação, responsável e comprovante', async () => {
    const ctx = await tesouraria();
    const registro = await lancamento(ctx, ctx.tesoureiro.id, {
      description: 'Mensalidade de setembro',
      amount: new Prisma.Decimal('45.90'),
    });
    await createReceipt({ transactionId: registro.id });

    const response = await exportar(ctx, { dataInicio: '2026-09-01', dataFim: '2026-09-30' });
    const linhas = response.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');

    expect(linhas[0]).toBe(
      '"id";"data";"descricao";"categoria_id";"categoria";"valor";"tipo";"status";"usuario_id";"possui_comprovante"',
    );
    expect(linhas[1]).toBe(
      [
        registro.id.toString(),
        '2026-09-10',
        'Mensalidade de setembro',
        ctx.categoria.id.toString(),
        'Mensalidades',
        '45.90',
        'ENTRADA',
        'ATIVO',
        ctx.tesoureiro.id.toString(),
        'sim',
      ]
        .map((valor) => `"${valor}"`)
        .join(';'),
    );
  });

  it('CA-F25-03: dado um período válido, quando o tesoureiro exporta, então recebe um arquivo CSV em UTF-8 para baixar, com uma linha por lançamento', async () => {
    const ctx = await tesouraria();
    await lancamento(ctx, ctx.tesoureiro.id, { description: 'Primeira; com "aspas"' });
    await lancamento(ctx, ctx.tesoureiro.id, { description: 'Segunda' });

    const response = await exportar(ctx, { dataInicio: '2026-09-01', dataFim: '2026-09-30' });
    const linhas = response.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');

    expect(response.headers['content-type']).toContain('text/csv');
    expect(response.headers['content-type']).toContain('utf-8');
    expect(response.headers['content-disposition']).toContain(
      'attachment; filename="lancamentos.csv"',
    );
    expect(response.text.startsWith('\uFEFF')).toBe(true);
    expect(linhas).toHaveLength(3);
    expect(response.text).toContain('"Primeira; com ""aspas"""');
  });

  it('CA-F25-04: dado filtros de tipo, categoria e responsável, quando o tesoureiro exporta, então o arquivo respeita os mesmos filtros da listagem', async () => {
    const ctx = await tesouraria();
    const { usuario: bruno } = await membro(ctx, {
      name: 'Bruno Costa',
      email: 'bruno@atletica.org',
    });
    const saida = await createCategory({ organizationId: ctx.organizacao.id, type: 'SAIDA' });
    await lancamento(ctx, ctx.tesoureiro.id, { description: 'ENTRADA-DA-ANA' });
    await lancamento(ctx, bruno.id, { description: 'ENTRADA-DO-BRUNO' });
    await lancamento(ctx, ctx.tesoureiro.id, {
      description: 'SAIDA-DA-ANA',
      categoryId: saida.id,
      type: 'SAIDA',
    });
    const filtros = {
      dataInicio: '2026-09-01',
      dataFim: '2026-09-30',
      tipo: 'ENTRADA',
      categoriaId: ctx.categoria.id.toString(),
      usuarioId: ctx.tesoureiro.id.toString(),
    };

    const arquivo = await exportar(ctx, filtros);
    const listagem = await api()
      .get('/lancamentos')
      .query(filtros)
      .set('Authorization', ctx.authorization);

    expect(arquivo.text).toContain('ENTRADA-DA-ANA');
    expect(arquivo.text).not.toContain('ENTRADA-DO-BRUNO');
    expect(arquivo.text).not.toContain('SAIDA-DA-ANA');
    expect(listagem.body.dados.map((item: { descricao: string }) => item.descricao)).toEqual([
      'ENTRADA-DA-ANA',
    ]);
  });
});
