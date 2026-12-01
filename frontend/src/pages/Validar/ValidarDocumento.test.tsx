import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import { fakeServer, renderApp } from '../../test-utils.tsx';

const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

const assinado = {
  codigo: 'ABCD-EFGH-JKMN',
  situacao: 'assinado',
  documento: {
    tipo: 'termo_compromisso',
    descricao: 'Termo de Compromisso de Estágio',
    hashSha256: SHA_ABC,
  },
  assinaturas: [
    {
      papel: 'REPRESENTANTE_UNDB',
      nome: 'Ana Souza',
      assinadoEm: '2026-11-24T13:05:00.000Z',
      metodo: 'SENHA',
      nivel: 'SIMPLES',
    },
    {
      papel: 'ESTAGIARIO',
      nome: 'Bruno Lima',
      assinadoEm: '2026-11-24T15:30:00.000Z',
      metodo: 'OTP',
      nivel: 'SIMPLES',
    },
  ],
  pendentes: [],
};

const pendente = {
  ...assinado,
  situacao: 'pendente',
  assinaturas: assinado.assinaturas.slice(0, 1),
  pendentes: [{ papel: 'SUPERVISOR' }, { papel: 'DIRETOR_ESP' }],
};

let pedidos: string[];

function servidor(resposta: { status: number; data?: unknown }) {
  pedidos = [];
  fakeServer((config) => {
    pedidos.push(`${config.method?.toUpperCase()} ${config.url}`);
    return resposta;
  });
}

// Caixa preta: a pessoa abre o link impresso no documento, sem estar logada.
describe('página pública /validar', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
  });

  it('abre sem login e mostra o formulário', () => {
    servidor({ status: 200, data: assinado });
    renderApp('/validar');
    expect(screen.getByRole('heading', { name: 'Validar documento' })).toBeInTheDocument();
    expect(screen.getByLabelText('Código de validação')).toBeInTheDocument();
    expect(pedidos).toEqual([]);
  });

  it('documento assinado: selo válido, partes, data no horário de Brasília e método', async () => {
    servidor({ status: 200, data: assinado });
    renderApp('/validar/abcd-efgh-jkmn');
    expect(await screen.findByText('Documento válido')).toBeInTheDocument();
    expect(pedidos).toEqual(['GET /validacao/ABCDEFGHJKMN']);
    expect(
      screen.getByRole('heading', { name: 'Termo de Compromisso de Estágio' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Ana Souza')).toBeInTheDocument();
    expect(screen.getByText('Representante da UNDB')).toBeInTheDocument();
    expect(screen.getByText('Assinou em 24/11/2026, 10:05 · senha do sistema')).toBeInTheDocument();
    expect(
      screen.getByText('Assinou em 24/11/2026, 12:30 · código enviado por e-mail'),
    ).toBeInTheDocument();
    expect(screen.getByText(SHA_ABC)).toBeInTheDocument();
  });

  it('documento com assinaturas faltando mostra quem ainda não assinou', async () => {
    servidor({ status: 200, data: pendente });
    renderApp('/validar/ABCD-EFGH-JKMN');
    expect(await screen.findByText('Assinaturas em andamento')).toBeInTheDocument();
    expect(screen.getByText('Supervisor(a)')).toBeInTheDocument();
    expect(screen.getByText('Diretor(a) da ESP-MA')).toBeInTheDocument();
    expect(screen.getAllByText('Ainda não assinou')).toHaveLength(2);
  });

  it('código inexistente: avisa sem repetir a consulta', async () => {
    servidor({ status: 404, data: { erro: 'codigo_nao_encontrado' } });
    renderApp('/validar/ABCD-EFGH-JKMN');
    expect(await screen.findByText('Documento não encontrado')).toBeInTheDocument();
    expect(pedidos).toHaveLength(1);
  });

  it('código mal formado na URL nem chega ao servidor', () => {
    servidor({ status: 200, data: assinado });
    renderApp('/validar/123');
    expect(screen.getByText('Código inválido')).toBeInTheDocument();
    expect(pedidos).toEqual([]);
  });

  it('digitar o código leva à URL do documento', async () => {
    servidor({ status: 200, data: assinado });
    const user = userEvent.setup();
    renderApp('/validar');
    await user.type(screen.getByLabelText('Código de validação'), 'abcd efgh jkmn');
    await user.click(screen.getByRole('button', { name: 'Validar' }));
    expect(await screen.findByText('Documento válido')).toBeInTheDocument();
    expect(pedidos).toEqual(['GET /validacao/ABCDEFGHJKMN']);
  });

  it('código digitado errado mostra o erro no campo', async () => {
    servidor({ status: 200, data: assinado });
    const user = userEvent.setup();
    renderApp('/validar');
    await user.type(screen.getByLabelText('Código de validação'), 'abc');
    await user.click(screen.getByRole('button', { name: 'Validar' }));
    expect(screen.getByRole('alert')).toHaveTextContent('12 caracteres');
    expect(pedidos).toEqual([]);
  });

  it('avisa que a conferência é com o PDF do documento, não com o dossiê (L105)', async () => {
    servidor({ status: 200, data: assinado });
    renderApp('/validar/ABCD-EFGH-JKMN');
    await screen.findByText('Documento válido');

    // A ajuda é a descrição acessível do campo de arquivo.
    expect(screen.getByLabelText('Selecionar PDF')).toHaveAccessibleDescription(
      'Envie o PDF do próprio Termo de Compromisso de Estágio, e não o dossiê do processo: o dossiê junta capa e página de evidências ao documento, é outro arquivo e não confere aqui.',
    );
  });

  it('cópia idêntica confere, cópia alterada não', async () => {
    servidor({ status: 200, data: assinado });
    const user = userEvent.setup();
    renderApp('/validar/ABCD-EFGH-JKMN');
    await screen.findByText('Documento válido');
    const campo = screen.getByLabelText('Selecionar PDF');

    await user.upload(campo, new File(['abc'], 'tce.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('A cópia confere')).toBeInTheDocument();

    await user.upload(campo, new File(['abd'], 'tce-editado.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('A cópia não confere')).toBeInTheDocument();
    expect(screen.getByText(/tce-editado\.pdf é diferente/)).toHaveTextContent(
      'Se você enviou o dossiê do processo, ele é outro arquivo (capa, documento assinado e evidências) e por isso não confere: envie o PDF do Termo de Compromisso de Estágio no lugar dele.',
    );
    await waitFor(() => expect(pedidos).toEqual(['GET /validacao/ABCDEFGHJKMN']));
  });
});
