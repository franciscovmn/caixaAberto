import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import {
  createCategory,
  createMembership,
  createOrganization,
  createTransaction,
  createUser,
} from '../factories/index.js';
import { createAuthorizationHeader } from '../helpers/auth.js';

describe('exportar movimentações em CSV (US31, BDD)', () => {
  it('Cenário 1 - exportar setembro baixa CSV com os campos pedidos, separado por ponto e vírgula e em UTF-8', async () => {
    // Dado que o tesoureiro filtrou os lançamentos de setembro
    const tesoureiro = await createUser();
    const organization = await createOrganization();
    await createMembership({
      userId: tesoureiro.id,
      organizationId: organization.id,
      role: 'TESOUREIRO',
    });
    const entradas = await createCategory({
      organizationId: organization.id,
      name: 'Doações',
      type: 'ENTRADA',
    });
    const saidas = await createCategory({
      organizationId: organization.id,
      name: 'Material',
      type: 'SAIDA',
    });
    const base = { organizationId: organization.id, userId: tesoureiro.id };
    const entrada = await createTransaction({
      ...base,
      categoryId: entradas.id,
      type: 'ENTRADA',
      amount: '300.00',
      date: new Date('2026-09-03T00:00:00.000Z'),
      description: 'Contribuição da turma',
      source: 'Turma A',
    });
    const saida = await createTransaction({
      ...base,
      categoryId: saidas.id,
      type: 'SAIDA',
      amount: '125.50',
      date: new Date('2026-09-10T00:00:00.000Z'),
      description: 'Compra de faixas',
      source: null,
      recipient: 'Gráfica Central',
    });
    await createTransaction({
      ...base,
      categoryId: entradas.id,
      date: new Date('2026-10-01T00:00:00.000Z'),
      description: 'FORA-DE-SETEMBRO',
    });

    // Quando aciona "Exportar CSV"
    const response = await request(createApp())
      .get('/lancamentos/export.csv')
      .query({ dataInicio: '2026-09-01', dataFim: '2026-09-30' })
      .set('Authorization', createAuthorizationHeader(tesoureiro));

    // Então um arquivo é baixado
    expect(response.status).toBe(200);
    expect(response.headers['content-disposition']).toContain('attachment');
    // codificado em UTF-8
    expect(response.headers['content-type']).toContain('text/csv; charset=utf-8');
    expect(response.text.startsWith('﻿')).toBe(true);
    expect(response.text).toContain('Gráfica Central');

    // separado por ponto e vírgula, com data, tipo, categoria, descrição, valor,
    // situação e origem/destinatário de cada lançamento
    const linhas = response.text.replace('﻿', '').trimEnd().split('\r\n');
    const celulas = linhas.map((linha) => linha.split(';').map((valor) => valor.slice(1, -1)));
    const cabecalho = celulas[0]!;
    for (const coluna of [
      'data',
      'tipo',
      'categoria',
      'descricao',
      'valor',
      'status',
      'origem',
      'destinatario',
    ]) {
      expect(cabecalho).toContain(coluna);
    }
    const campo = (linha: string[], coluna: string) => linha[cabecalho.indexOf(coluna)];

    // um registro por lançamento de setembro, do mais recente para o mais antigo
    expect(celulas).toHaveLength(3);
    const [linhaSaida, linhaEntrada] = [celulas[1]!, celulas[2]!];
    expect(campo(linhaSaida, 'id')).toBe(saida.id.toString());
    expect(campo(linhaSaida, 'data')).toBe('2026-09-10');
    expect(campo(linhaSaida, 'tipo')).toBe('SAIDA');
    expect(campo(linhaSaida, 'categoria')).toBe('Material');
    expect(campo(linhaSaida, 'descricao')).toBe('Compra de faixas');
    expect(campo(linhaSaida, 'valor')).toBe('125.50');
    expect(campo(linhaSaida, 'status')).toBe('ATIVO');
    expect(campo(linhaSaida, 'destinatario')).toBe('Gráfica Central');
    expect(campo(linhaEntrada, 'id')).toBe(entrada.id.toString());
    expect(campo(linhaEntrada, 'data')).toBe('2026-09-03');
    expect(campo(linhaEntrada, 'tipo')).toBe('ENTRADA');
    expect(campo(linhaEntrada, 'categoria')).toBe('Doações');
    expect(campo(linhaEntrada, 'valor')).toBe('300.00');
    expect(campo(linhaEntrada, 'origem')).toBe('Turma A');
    expect(response.text).not.toContain('FORA-DE-SETEMBRO');
  });
});
