import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { MembersPage } from '../src/pages/MembersPage';
import { UserEditPage } from '../src/pages/UserEditPage';
import { autenticar, stubApi } from './helpers/api';

const ORGANIZACOES_DO_USUARIO = {
  dados: [
    {
      vinculoId: '15',
      papel: 'TESOUREIRO',
      dataVinculo: '2026-10-14',
      organizacao: { id: '2' },
    },
  ],
};

const MEMBROS = {
  dados: [
    {
      id: '12',
      usuario: { id: '5', nome: 'Maria Souza', email: 'maria@grupo.org', ativo: true },
      papel: 'CONSULTOR',
      dataVinculo: '2026-09-24',
      ativo: true,
    },
  ],
};

const MARIA = { id: '5', name: 'Maria Souza', email: 'maria@grupo.org', active: true };

function renderizar(caminho: string) {
  return render(
    <MemoryRouter initialEntries={[caminho]}>
      <Routes>
        <Route path="/organizacao/membros" element={<MembersPage />} />
        <Route path="/organizacao/membros/:id/editar" element={<UserEditPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function abrirEdicaoDaMaria() {
  autenticar();
  stubApi({ '/users/5': { body: MARIA } });
  renderizar('/organizacao/membros/5/editar');
  await screen.findByRole('heading', { name: 'Editar usuário' });
  return userEvent.setup();
}

// US04: cenários de aceitação da tela de edição, com o ID do critério do OpenProject no nome.
describe('UserEditPage - US04 Alterar usuário (cenários BDD)', () => {
  it('CA-F03-05: dado a lista de membros, quando o tesoureiro escolhe Editar na linha da Maria, então o formulário abre com os dados dela', async () => {
    autenticar();
    stubApi({
      '/users/me/organizacoes': { body: ORGANIZACOES_DO_USUARIO },
      '/organizacoes/2/membros': { body: MEMBROS },
      '/users/5': { body: MARIA },
    });
    const usuario = userEvent.setup();
    renderizar('/organizacao/membros');

    const tabela = await screen.findByRole('region', { name: 'Membros da organização' });
    const linha = within(tabela).getByText('Maria Souza').closest('tr')!;
    await usuario.click(within(linha).getByRole('link', { name: 'Editar' }));

    expect(await screen.findByRole('heading', { name: 'Editar usuário' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nome')).toHaveValue('Maria Souza');
    expect(screen.getByLabelText('E-mail')).toHaveValue('maria@grupo.org');
  });

  it('CA-F03-06: dado o formulário aberto, quando o tesoureiro apaga o nome e digita um e-mail sem domínio, então a tela aponta os dois erros e não chama a API', async () => {
    const usuario = await abrirEdicaoDaMaria();
    const api = stubApi({ '/users/5': { body: MARIA } });

    await usuario.clear(screen.getByLabelText('Nome'));
    await usuario.clear(screen.getByLabelText('E-mail'));
    await usuario.type(screen.getByLabelText('E-mail'), 'maria@grupo');
    await usuario.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    expect(screen.getByText('Informe o nome do usuário.')).toBeInTheDocument();
    expect(screen.getByText('Informe um e-mail válido.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Nome/)).toHaveAttribute('aria-invalid', 'true');
    expect(api.chamadas).toHaveLength(0);
  });

  it('CA-F03-07: dado um e-mail que já pertence a outra conta, quando o tesoureiro salva, então a tela mostra a recusa da API e mantém o que foi digitado', async () => {
    const usuario = await abrirEdicaoDaMaria();
    stubApi({
      '/users/5': { status: 400, body: { erro: 'E-mail já cadastrado' } },
    });

    await usuario.clear(screen.getByLabelText('E-mail'));
    await usuario.type(screen.getByLabelText('E-mail'), 'bruno@grupo.org');
    await usuario.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    expect(await screen.findByText('E-mail já cadastrado')).toBeInTheDocument();
    expect(screen.getByLabelText('E-mail')).toHaveValue('bruno@grupo.org');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('CA-F03-08: dado nome e e-mail válidos, quando o tesoureiro salva, então a tela envia os dados sem espaços sobrando e confirma a gravação', async () => {
    const usuario = await abrirEdicaoDaMaria();
    const api = stubApi({
      '/users/5': {
        body: { ...MARIA, name: 'Maria Souza Lima', email: 'maria.lima@grupo.org' },
      },
    });

    await usuario.clear(screen.getByLabelText('Nome'));
    await usuario.type(screen.getByLabelText('Nome'), '  Maria Souza Lima  ');
    await usuario.clear(screen.getByLabelText('E-mail'));
    await usuario.type(screen.getByLabelText('E-mail'), 'maria.lima@grupo.org');
    await usuario.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Dados do usuário atualizados com sucesso.',
    );
    expect(api.chamadasPara('/users/5')[0]).toMatchObject({
      method: 'PUT',
      body: { name: 'Maria Souza Lima', email: 'maria.lima@grupo.org' },
    });
    expect(screen.getByLabelText('Nome')).toHaveValue('Maria Souza Lima');
  });

  it('avisa e oferece a volta para membros quando o usuário não é encontrado', async () => {
    autenticar();
    stubApi({ '/users/99': { status: 404, body: { erro: 'Usuário não encontrado' } } });

    renderizar('/organizacao/membros/99/editar');

    expect(await screen.findByRole('alert')).toHaveTextContent('Usuário não encontrado');
    expect(screen.getByRole('link', { name: 'Voltar para membros' })).toBeInTheDocument();
  });
});
