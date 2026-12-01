import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import * as servico from '../../services/analiseService.ts';
import { loginAs, renderWithProviders } from '../../test-utils.tsx';
import { reiniciarServidorFalso, usarServidorFalso } from '../../test/servidorFalsoAnalise.ts';
import AnaliseProcesso from './AnaliseProcesso.tsx';

vi.mock('../../services/analiseService.ts', async (original) => {
  const real = await original<typeof import('../../services/analiseService.ts')>();
  return {
    ...real,
    buscarProcessoParaAnalise: vi.fn(real.buscarProcessoParaAnalise),
    concluirAnalise: vi.fn(real.concluirAnalise),
  };
});

vi.mock('../../services/retornoService.ts', () => ({
  listarDocumentos: vi.fn().mockResolvedValue([]),
  removerDocumento: vi.fn(),
}));

const abrir = (id: string) => {
  loginAs('COORDENACAO_SES');
  return renderWithProviders(
    <Routes>
      <Route path="/gerenciamento/processos/:id" element={<AnaliseProcesso />} />
    </Routes>,
    `/gerenciamento/processos/${id}`,
  );
};

const botao = (nome: string | RegExp) => screen.getByRole('button', { name: nome });
const naLista = (nome: RegExp) =>
  within(screen.getByRole('navigation', { name: 'Documentos do processo' })).getByRole('button', {
    name: nome,
  });

describe('AnaliseProcesso — id hostil na URL', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
    reiniciarServidorFalso();
    usarServidorFalso();
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'id "%s" é processo não encontrado, sem quebrar a tela',
    async (id) => {
      abrir(id);
      expect(await screen.findByRole('alert')).toHaveTextContent('Processo não encontrado.');
    },
  );

  it('ao trocar de processo, a confirmação aberta do anterior não fica na tela', async () => {
    loginAs('COORDENACAO_SES');
    renderWithProviders(
      <Routes>
        <Route
          path="/gerenciamento/processos/:id"
          element={
            <>
              <Link to="/gerenciamento/processos/demo">ir para outro processo</Link>
              <AnaliseProcesso />
            </>
          }
        />
      </Routes>,
      '/gerenciamento/processos/em-analise',
    );
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    await userEvent.click(screen.getByRole('button', { name: /Devolver com pendência/ }));
    expect(screen.getByText('A UNDB precisará corrigir e reenviar:')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: 'ir para outro processo' }));
    await screen.findByRole('heading', { name: 'Processo DEMO' });
    expect(screen.queryByText('A UNDB precisará corrigir e reenviar:')).not.toBeInTheDocument();
  });
});

describe('AnaliseProcesso', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
    reiniciarServidorFalso();
    usarServidorFalso();
    vi.mocked(servico.concluirAnalise).mockClear();
  });

  it('abre um processo enviado e só libera as decisões depois de iniciar a análise', async () => {
    abrir('demo');
    expect(await screen.findByRole('heading', { name: 'Processo DEMO' })).toBeInTheDocument();
    expect(screen.getAllByText('Enviado').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Aprovar documento' })).not.toBeInTheDocument();
    // O aviso aparece uma vez, no resumo; os documentos não o repetem.
    const aviso = screen.getAllByText(/Inicie a análise para decidir/);
    expect(aviso).toHaveLength(1);
    expect(
      within(screen.getByRole('region', { name: 'Resumo da análise' })).getByText(
        /Inicie a análise para decidir/,
      ),
    ).toBeInTheDocument();
    await userEvent.click(naLista(/Apólice de seguro/));
    expect(screen.getAllByText(/Inicie a análise para decidir/)).toHaveLength(1);

    await userEvent.click(botao('Iniciar análise'));
    expect(await screen.findByRole('button', { name: 'Aprovar documento' })).toBeInTheDocument();
    expect(screen.getAllByText('Em análise').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Iniciar análise' })).not.toBeInTheDocument();
  });

  it('mostra metadados e hash do documento selecionado', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    await userEvent.click(naLista(/Plano de atividades/));
    expect(screen.getByText('plano-atividades.pdf')).toBeInTheDocument();
    expect(screen.getByText(/^[0-9a-f]{64}$/)).toBeInTheDocument();
  });

  it('pendência sem comentário é recusada e nada muda', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    await userEvent.click(naLista(/Documentos pessoais.*Ana|Ana Souza/));
    await userEvent.click(botao('Apontar pendência'));
    await userEvent.type(screen.getByLabelText('Comentário da pendência'), '   ');
    await userEvent.click(botao('Registrar pendência'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Explique o que precisa/);
    expect(screen.getByText('3 de 7 analisados')).toBeInTheDocument();
  });

  it('registra pendência comentada e mostra o comentário no documento', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    await userEvent.click(naLista(/Ana Souza/));
    await userEvent.click(botao('Apontar pendência'));
    await userEvent.type(screen.getByLabelText('Comentário da pendência'), 'CPF ilegível');
    await userEvent.click(botao('Registrar pendência'));
    await waitFor(() => expect(screen.getByText('4 de 7 analisados')).toBeInTheDocument());
    await userEvent.click(naLista(/Ana Souza/));
    expect(screen.getByText('CPF ilegível')).toBeInTheDocument();
  });

  it('aprovar o processo só habilita com todos aprovados e pede confirmação', async () => {
    abrir('demo');
    await screen.findByRole('heading', { name: 'Processo DEMO' });
    await userEvent.click(botao('Iniciar análise'));
    await screen.findByRole('button', { name: 'Aprovar documento' });
    expect(botao('Aprovar processo')).toBeDisabled();

    for (let i = 0; i < 7; i++) {
      await userEvent.click(botao('Aprovar documento'));
      await waitFor(() => expect(screen.getByText(`${i + 1} de 7 analisados`)).toBeInTheDocument());
    }
    expect(botao('Aprovar processo')).toBeEnabled();

    await userEvent.click(botao('Aprovar processo'));
    const dialogo = await screen.findByRole('dialog');
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar aprovação' }));
    // Fica em `aprovado` (RF-07): a coordenação gera os TCEs antes de iniciar as assinaturas.
    expect(
      (await screen.findAllByText(/gere os TCEs e inicie as assinaturas no quadro/i)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText('Aguardando assinaturas')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aprovar documento' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aprovar processo' })).not.toBeInTheDocument();
  });

  it('devolver com pendência só habilita com ao menos uma pendência', async () => {
    abrir('demo');
    await screen.findByRole('heading', { name: 'Processo DEMO' });
    await userEvent.click(botao('Iniciar análise'));
    await screen.findByRole('button', { name: 'Aprovar documento' });
    expect(botao('Devolver com pendência')).toBeDisabled();

    await userEvent.click(naLista(/Apólice de seguro/));
    await userEvent.click(botao('Apontar pendência'));
    await userEvent.type(screen.getByLabelText('Comentário da pendência'), 'Apólice vencida');
    await userEvent.click(botao('Registrar pendência'));
    await waitFor(() => expect(botao('Devolver com pendência')).toBeEnabled());
  });

  it('pendência registrada vale para a rodada: o documento não volta a aprovado', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    await userEvent.click(naLista(/Apólice de seguro/));
    expect(botao('Aprovar documento')).toBeDisabled();
  });

  it('a coordenação registra uma observação sem mudar a decisão do documento', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    await userEvent.click(naLista(/Ana Souza/));
    await userEvent.click(botao('Adicionar observação'));
    await userEvent.type(
      screen.getByLabelText('Adicionar observação'),
      'Foto um pouco escura, mas legível',
    );
    await userEvent.click(botao('Enviar'));
    expect(await screen.findByText('Foto um pouco escura, mas legível')).toBeInTheDocument();
    expect(screen.getByText('3 de 7 analisados')).toBeInTheDocument();
  });

  it('aprovado: gera os TCEs e só então libera o início das assinaturas', async () => {
    abrir('demo');
    await screen.findByRole('heading', { name: 'Processo DEMO' });
    await userEvent.click(botao('Iniciar análise'));
    await screen.findByRole('button', { name: 'Aprovar documento' });
    for (let i = 0; i < 7; i++) {
      await userEvent.click(botao('Aprovar documento'));
      await waitFor(() => expect(screen.getByText(`${i + 1} de 7 analisados`)).toBeInTheDocument());
    }
    await userEvent.click(botao('Aprovar processo'));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Confirmar aprovação',
      }),
    );

    expect(await screen.findByRole('button', { name: 'Iniciar assinaturas' })).toBeDisabled();
    await userEvent.click(botao('Gerar TCEs'));
    await waitFor(() => expect(botao('Iniciar assinaturas')).toBeEnabled());
    expect(screen.getAllByText(/TCE gerado em/)).toHaveLength(2);

    // A coordenação confere o PDF gerado antes de iniciar (o TCE não aparece na lista de documentos).
    const janela = { location: { href: '' }, close: vi.fn() };
    const abrirJanela = vi.spyOn(window, 'open').mockReturnValue(janela as unknown as Window);
    const [abrirPdf] = screen.getAllByRole('button', { name: /Abrir o PDF do TCE de/ });
    await userEvent.click(abrirPdf);
    await waitFor(() => expect(janela.location.href).not.toBe(''));
    expect(abrirJanela).toHaveBeenCalledWith('', '_blank');
    abrirJanela.mockRestore();

    await userEvent.click(botao('Iniciar assinaturas'));
    expect(await screen.findByText(/Assinaturas iniciadas/)).toBeInTheDocument();
    expect(screen.getAllByText('Aguardando assinaturas').length).toBeGreaterThan(0);
  });

  it('aguardando assinaturas: mostra quem assinou e permite reenviar o link de quem falta', async () => {
    abrir('aprovado');
    await screen.findByRole('heading', { name: 'Processo APROVADO' });
    expect(await screen.findAllByText('1 de 4 assinaturas')).toHaveLength(2);
    expect(screen.getAllByText('Assinado').length).toBe(2);
    const reenviar = screen.getAllByRole('button', { name: 'Reenviar link' });
    // Representante assina logado: não recebe link. Faltam supervisor e estagiário em cada TCE.
    expect(reenviar).toHaveLength(4);
    await userEvent.click(reenviar[0]);
    expect(await screen.findByText(/Link reenviado para/)).toBeInTheDocument();
  });

  it('devolve o processo para a UNDB e fica somente leitura', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    await userEvent.click(botao('Devolver com pendência'));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText(/Apólice de seguro/)).toBeInTheDocument();
    await userEvent.click(within(dialogo).getByRole('button', { name: 'Devolver processo' }));
    expect((await screen.findAllByText('Pendência')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Aprovar documento' })).not.toBeInTheDocument();
    expect(screen.getByText(/aguardando a correção da UNDB/i)).toBeInTheDocument();
    // Desde o #107 a devolução avisa o representante por e-mail.
    expect(screen.getByText(/recebe um aviso por e-mail/)).toBeInTheDocument();
    expect(screen.queryByText(/não envia e-mail/)).not.toBeInTheDocument();
  });

  it('processo já aprovado abre somente leitura', async () => {
    abrir('aprovado');
    await screen.findByRole('heading', { name: 'Processo APROVADO' });
    expect(screen.queryByRole('button', { name: 'Aprovar documento' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aprovar processo' })).not.toBeInTheDocument();
  });

  it('processo inexistente mostra mensagem e permite tentar de novo', async () => {
    abrir('nao-existe');
    expect(await screen.findByText('Processo não encontrado.')).toBeInTheDocument();
    expect(botao('Tentar de novo')).toBeInTheDocument();
  });

  it('erro ao carregar mostra mensagem e recarrega ao tentar de novo', async () => {
    vi.mocked(servico.buscarProcessoParaAnalise).mockRejectedValueOnce(new Error('rede'));
    abrir('demo');
    expect(await screen.findByText(/Não foi possível carregar o processo/)).toBeInTheDocument();
    await userEvent.click(botao('Tentar de novo'));
    expect(await screen.findByRole('heading', { name: 'Processo DEMO' })).toBeInTheDocument();
  });

  it('falha ao concluir mantém o status e avisa', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    vi.mocked(servico.concluirAnalise).mockRejectedValueOnce(new Error('rede'));
    await userEvent.click(botao('Devolver com pendência'));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Devolver processo' }),
    );
    expect(await screen.findByText(/Não foi possível concluir a análise/)).toBeInTheDocument();
    expect(screen.getAllByText('Em análise').length).toBeGreaterThan(0);
  });

  it('processo aguardando assinaturas mostra o envio de retorno da SES; enviado não mostra', async () => {
    abrir('aprovado');
    expect(
      await screen.findByRole('heading', { name: 'Documentos de retorno da SES' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar retorno' })).toBeInTheDocument();
  });

  it('processo enviado não mostra a área de retorno da SES', async () => {
    abrir('demo');
    await screen.findByRole('heading', { name: 'Processo DEMO' });
    expect(
      screen.queryByRole('heading', { name: 'Documentos de retorno da SES' }),
    ).not.toBeInTheDocument();
  });

  it('sem comentário órfão não há seção de histórico', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    expect(screen.queryByRole('region', { name: 'Histórico do processo' })).not.toBeInTheDocument();
  });

  it('mostra no histórico os comentários do arquivo substituído, do mais antigo ao mais novo', async () => {
    // O representante troca a apólice devolvida: o comentário perde o vínculo com o documento.
    loginAs('REPRESENTANTE_UNDB');
    await servico.comentarDocumento(
      'devolvido',
      'devolvido:apolice',
      'resposta',
      'Segue a apólice vigente',
    );
    await servico.substituirDocumento(
      'devolvido',
      'devolvido:apolice',
      new File(['apolice nova'], 'apolice-nova.pdf', { type: 'application/pdf' }),
    );

    abrir('devolvido');
    const historico = await screen.findByRole('region', { name: 'Histórico do processo' });
    const itens = within(historico).getAllByRole('listitem');
    expect(itens).toHaveLength(2);
    expect(itens[0]).toHaveTextContent(
      'Pendência · Coordenação SES (Coordenação SES) · 14/11/2026',
    );
    expect(itens[0]).toHaveTextContent('A apólice está vencida. Envie a vigente.');
    expect(itens[1]).toHaveTextContent('Resposta da UNDB · Representante UNDB');
    expect(itens[1]).toHaveTextContent('Segue a apólice vigente');
    expect(within(historico).queryByRole('button')).not.toBeInTheDocument();
  });
});
