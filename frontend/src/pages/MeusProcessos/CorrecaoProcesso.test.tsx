import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession } from '../../auth/session.ts';
import { queryClient } from '../../lib/queryClient.ts';
import * as servico from '../../services/analiseService.ts';
import { ArquivoRecusadoError } from '../../services/uploadService.ts';
import { loginAs, renderWithProviders } from '../../test-utils.tsx';
import {
  reiniciarServidorFalso,
  tornarRascunho,
  usarServidorFalso,
} from '../../test/servidorFalsoAnalise.ts';
import CorrecaoProcesso from './CorrecaoProcesso.tsx';
import MeusProcessos from './MeusProcessos.tsx';

vi.mock('../../services/retornoService.ts', () => ({
  listarDocumentos: vi.fn().mockResolvedValue([]),
  removerDocumento: vi.fn(),
}));

vi.mock('../../services/analiseService.ts', async (original) => {
  const real = await original<typeof import('../../services/analiseService.ts')>();
  return {
    ...real,
    buscarProcessoParaAnalise: vi.fn(real.buscarProcessoParaAnalise),
    substituirDocumento: vi.fn(real.substituirDocumento),
    reenviarProcesso: vi.fn(real.reenviarProcesso),
    excluirRascunho: vi.fn(real.excluirRascunho),
  };
});

// Conteúdo único por arquivo: o mesmo conteúdo em dois documentos é tratado como arquivo repetido.
let sequencia = 0;
const pdf = (nome = 'corrigido.pdf') =>
  new File([`conteudo-${sequencia++}`], nome, { type: 'application/pdf' });

const abrir = (id: string) => {
  loginAs('REPRESENTANTE_UNDB');
  return renderWithProviders(
    <Routes>
      <Route path="/gerenciamento/meus-processos/:id" element={<CorrecaoProcesso />} />
      <Route path="/gerenciamento/meus-processos" element={<p>Tela da lista</p>} />
    </Routes>,
    `/gerenciamento/meus-processos/${id}`,
  );
};

const botao = (nome: string | RegExp) => screen.getByRole('button', { name: nome });
const anexo = (rotulo: string) => screen.getByLabelText(`Anexar nova versão de ${rotulo}`);
const APOLICE = 'Apólice de seguro';
const DECLARACAO = 'Declaração do responsável (Bia Lima)';
const cartao = (titulo: string | RegExp) =>
  screen.getByText(titulo, { selector: 'strong' }).closest('li') as HTMLElement;

describe('CorrecaoProcesso', () => {
  beforeEach(() => {
    clearSession();
    queryClient.clear();
    reiniciarServidorFalso();
    usarServidorFalso();
    vi.mocked(servico.buscarProcessoParaAnalise).mockClear();
    vi.mocked(servico.substituirDocumento).mockClear();
    vi.mocked(servico.reenviarProcesso).mockClear();
    vi.mocked(servico.excluirRascunho).mockClear();
  });

  it('rascunho mostra a data de criação, não de envio', async () => {
    tornarRascunho('demo');
    abrir('demo');
    expect(await screen.findByText(/rascunho criado em 01\/10\/2026/)).toBeInTheDocument();
    expect(screen.queryByText(/enviado em/)).not.toBeInTheDocument();
  });

  describe('excluir rascunho (L82-16)', () => {
    const abrirRascunho = async () => {
      tornarRascunho('demo');
      loginAs('REPRESENTANTE_UNDB');
      renderWithProviders(
        <Routes>
          <Route path="/gerenciamento/meus-processos/:id" element={<CorrecaoProcesso />} />
          <Route path="/gerenciamento/meus-processos" element={<MeusProcessos />} />
        </Routes>,
        '/gerenciamento/meus-processos/demo',
      );
      await userEvent.click(await screen.findByRole('button', { name: 'Excluir rascunho' }));
      return screen.getByRole('dialog', { name: 'Excluir rascunho' });
    };

    it('pede confirmação; cancelar não exclui nada', async () => {
      const dialogo = await abrirRascunho();
      expect(dialogo).toHaveTextContent('não pode ser desfeita');
      await userEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(servico.excluirRascunho).not.toHaveBeenCalled();
    });

    it('confirmado, exclui e volta para Meus processos com o aviso', async () => {
      const dialogo = await abrirRascunho();
      await userEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar exclusão' }));

      const tabela = await screen.findByRole('table', { name: 'Meus processos' });
      expect(within(tabela).queryByRole('rowheader', { name: 'DEMO' })).not.toBeInTheDocument();
      expect(screen.getByText('O processo DEMO foi excluído.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Fechar notificação' }));
      expect(screen.queryByText('Rascunho excluído')).not.toBeInTheDocument();
    });

    it('falha mantém a tela, avisa e permite tentar de novo', async () => {
      vi.mocked(servico.excluirRascunho).mockRejectedValueOnce(new Error('rede'));
      const dialogo = await abrirRascunho();
      await userEvent.click(within(dialogo).getByRole('button', { name: 'Confirmar exclusão' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Não foi possível excluir o rascunho.',
      );
      expect(botao('Excluir rascunho')).toBeEnabled();
    });
  });

  it.each(['demo', 'devolvido', 'aprovado'])(
    'processo %s (já enviado) não tem exclusão',
    async (id) => {
      abrir(id);
      await screen.findByRole('region', { name: 'Resumo do processo' });
      expect(screen.queryByRole('button', { name: 'Excluir rascunho' })).not.toBeInTheDocument();
    },
  );

  it('mostra o motivo da pendência só nos documentos devolvidos e trava o reenvio', async () => {
    const { container } = abrir('devolvido');
    expect(await screen.findByRole('heading', { name: 'Processo DEVOLVID' })).toBeInTheDocument();
    expect(container.querySelectorAll('.mp-doc--pendencia')).toHaveLength(2);

    const apolice = cartao('Apólice de seguro');
    expect(
      within(apolice).getByText('A apólice está vencida. Envie a vigente.'),
    ).toBeInTheDocument();
    expect(
      within(cartao('Plano de atividades')).queryByText(/Motivo da pendência/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Anexar nova versão de Plano de atividades'),
    ).not.toBeInTheDocument();

    expect(botao('Reenviar processo')).toBeDisabled();
    expect(screen.getByText(/Substitua os 2 documentos com pendência/)).toBeInTheDocument();
  });

  it('anexar a nova versão atualiza o documento e conta uma pendência a menos', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });

    await userEvent.upload(anexo(APOLICE), pdf('apolice-vigente.pdf'));

    await waitFor(() =>
      expect(within(cartao(APOLICE)).getByText('Aguardando análise')).toBeInTheDocument(),
    );
    const apolice = cartao(APOLICE);
    expect(within(apolice).getByText(/apolice-vigente\.pdf/)).toBeInTheDocument();
    expect(
      within(apolice).queryByLabelText(`Anexar nova versão de ${APOLICE}`),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Substitua o documento com pendência/)).toBeInTheDocument();
    expect(botao('Reenviar processo')).toBeDisabled();
  });

  it('com todas as pendências corrigidas, reenvia o processo e passa a só acompanhar', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), pdf());
    await waitFor(() =>
      expect(screen.queryByLabelText(`Anexar nova versão de ${APOLICE}`)).not.toBeInTheDocument(),
    );
    await userEvent.upload(anexo(DECLARACAO), pdf());
    await waitFor(() => expect(botao('Reenviar processo')).toBeEnabled());
    expect(screen.getByText(/Todas as pendências foram corrigidas/)).toBeInTheDocument();

    await userEvent.click(botao('Reenviar processo'));
    const modal = screen.getByText(/os documentos já aprovados continuam/i);
    expect(modal).toBeInTheDocument();
    await userEvent.click(botao('Confirmar reenvio'));

    await waitFor(() => expect(servico.reenviarProcesso).toHaveBeenCalledWith('devolvido'));
    expect(await screen.findByText('Processo reenviado')).toBeInTheDocument();
    expect(screen.getAllByText('Enviado').length).toBeGreaterThan(0);
    expect(
      screen.getByText(/aguardando a coordenação da SES iniciar a análise/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reenviar processo' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Anexar nova versão/)).not.toBeInTheDocument();
  });

  it('cancelar a confirmação não reenvia', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), pdf());
    await waitFor(() =>
      expect(screen.queryByLabelText(`Anexar nova versão de ${APOLICE}`)).not.toBeInTheDocument(),
    );
    await userEvent.upload(anexo(DECLARACAO), pdf());
    await waitFor(() => expect(botao('Reenviar processo')).toBeEnabled());
    await userEvent.click(botao('Reenviar processo'));
    await userEvent.click(botao('Cancelar'));
    expect(servico.reenviarProcesso).not.toHaveBeenCalled();
    expect(screen.queryByText(/os documentos já aprovados continuam/i)).not.toBeInTheDocument();
  });

  it('recusa arquivo que não é PDF, sem chamar o serviço', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), new File(['x'], 'foto.png', { type: 'image/png' }), {
      applyAccept: false,
    });
    expect(await within(cartao(APOLICE)).findByRole('alert')).toHaveTextContent(
      'Envie o arquivo em PDF',
    );
    expect(servico.substituirDocumento).not.toHaveBeenCalled();
    expect(within(cartao(APOLICE)).getByText('Pendência')).toBeInTheDocument();
  });

  it('recusa arquivo acima do limite de 20 MB', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    const grande = new File(['x'], 'grande.pdf', { type: 'application/pdf' });
    Object.defineProperty(grande, 'size', { value: 21 * 1024 * 1024 });
    await userEvent.upload(anexo(APOLICE), grande);
    expect(await within(cartao(APOLICE)).findByRole('alert')).toHaveTextContent('O limite é 20 MB');
    expect(servico.substituirDocumento).not.toHaveBeenCalled();
  });

  it('barra o mesmo arquivo anexado em dois documentos', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    const igual = new File(['mesmo-conteudo'], 'a.pdf', { type: 'application/pdf' });
    await userEvent.upload(anexo(APOLICE), igual);
    await waitFor(() =>
      expect(screen.queryByLabelText(`Anexar nova versão de ${APOLICE}`)).not.toBeInTheDocument(),
    );
    await userEvent.upload(
      anexo(DECLARACAO),
      new File(['mesmo-conteudo'], 'b.pdf', { type: 'application/pdf' }),
    );
    expect(await within(cartao('Declaração do responsável')).findByRole('alert')).toHaveTextContent(
      'Este arquivo já foi anexado em outro documento',
    );
    expect(within(cartao('Declaração do responsável')).getByText('Pendência')).toBeInTheDocument();
  });

  it('um erro some quando a próxima tentativa dá certo', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), new File(['x'], 'foto.png', { type: 'image/png' }), {
      applyAccept: false,
    });
    expect(await within(cartao(APOLICE)).findByRole('alert')).toBeInTheDocument();
    await userEvent.upload(anexo(APOLICE), pdf());
    await waitFor(() =>
      expect(within(cartao(APOLICE)).queryByRole('alert')).not.toBeInTheDocument(),
    );
  });

  it('se o status mudou no servidor (409), avisa para recarregar', async () => {
    vi.mocked(servico.substituirDocumento).mockRejectedValueOnce(
      new servico.TransicaoInvalidaError(),
    );
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), pdf());
    expect(await within(cartao(APOLICE)).findByRole('alert')).toHaveTextContent(
      'O status deste processo mudou',
    );
  });

  it('mostra o motivo da recusa quando o servidor não aceita o arquivo', async () => {
    vi.mocked(servico.substituirDocumento).mockRejectedValueOnce(
      new ArquivoRecusadoError('apenas arquivos PDF são aceitos'),
    );
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), pdf());
    expect(await within(cartao(APOLICE)).findByRole('alert')).toHaveTextContent(
      'O servidor recusou o arquivo: apenas arquivos PDF são aceitos',
    );
  });

  it('falha inesperada ao anexar mantém tudo como estava', async () => {
    vi.mocked(servico.substituirDocumento).mockRejectedValueOnce(new Error('rede'));
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), pdf());
    expect(await within(cartao(APOLICE)).findByRole('alert')).toHaveTextContent(
      'Nada foi alterado',
    );
    expect(within(cartao(APOLICE)).getByText('Pendência')).toBeInTheDocument();
  });

  it('falha ao reenviar mostra o erro e mantém o processo devolvido', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), pdf());
    await waitFor(() =>
      expect(screen.queryByLabelText(`Anexar nova versão de ${APOLICE}`)).not.toBeInTheDocument(),
    );
    await userEvent.upload(anexo(DECLARACAO), pdf());
    await waitFor(() => expect(botao('Reenviar processo')).toBeEnabled());
    vi.mocked(servico.reenviarProcesso).mockRejectedValueOnce(new Error('rede'));
    await userEvent.click(botao('Reenviar processo'));
    await userEvent.click(botao('Confirmar reenvio'));
    expect(await screen.findByText(/Não foi possível reenviar o processo/)).toBeInTheDocument();
    expect(screen.getAllByText('Pendência', { selector: '.badge' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Processo reenviado')).not.toBeInTheDocument();
  });

  it.each([
    ['demo', /aguardando a coordenação da SES iniciar a análise/],
    ['em-analise', /A coordenação da SES está analisando/],
    ['aprovado', /Aguardando as assinaturas do TCE/],
  ])('processo %s é só de leitura, com o aviso do status', async (id, aviso) => {
    abrir(id);
    await screen.findByRole('heading', { name: /^Processo / });
    expect(screen.getByText(aviso)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Anexar nova versão/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reenviar processo' })).not.toBeInTheDocument();
  });

  it('em análise, a pendência ainda provisória não aparece nem pode ser trocada', async () => {
    abrir('em-analise');
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    // A coordenação marcou a apólice, mas ainda não devolveu o processo: nada a corrigir.
    expect(within(cartao(APOLICE)).getByText('Aguardando análise')).toBeInTheDocument();
    expect(within(cartao(APOLICE)).queryByText('Pendência')).not.toBeInTheDocument();
    expect(within(cartao(APOLICE)).queryByText(/Motivo da pendência/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Anexar nova versão/)).not.toBeInTheDocument();
  });

  it('processo inexistente', async () => {
    abrir('nao-existe');
    expect(await screen.findByRole('alert')).toHaveTextContent('Processo não encontrado.');
    await userEvent.click(screen.getByRole('link', { name: 'Voltar para Meus processos' }));
    expect(screen.getByText('Tela da lista')).toBeInTheDocument();
  });

  it.each(['__proto__', 'constructor', 'toString'])(
    'id "%s" na URL é processo não encontrado, sem quebrar a tela',
    async (id) => {
      abrir(id);
      expect(await screen.findByRole('alert')).toHaveTextContent('Processo não encontrado.');
    },
  );

  it('arquivo vazio é recusado antes de chamar o serviço', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), new File([], 'vazio.pdf', { type: 'application/pdf' }));
    expect(await within(cartao(APOLICE)).findByRole('alert')).toHaveTextContent(
      'O arquivo está vazio',
    );
    expect(servico.substituirDocumento).not.toHaveBeenCalled();
  });

  it('ao trocar de processo, erro, aviso e confirmação do anterior não ficam na tela', async () => {
    loginAs('REPRESENTANTE_UNDB');
    renderWithProviders(
      <Routes>
        <Route
          path="/gerenciamento/meus-processos/:id"
          element={
            <>
              <Link to="/gerenciamento/meus-processos/em-analise">ir para outro processo</Link>
              <CorrecaoProcesso />
            </>
          }
        />
      </Routes>,
      '/gerenciamento/meus-processos/devolvido',
    );
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    await userEvent.upload(anexo(APOLICE), new File(['x'], 'foto.png', { type: 'image/png' }), {
      applyAccept: false,
    });
    expect(await within(cartao(APOLICE)).findByRole('alert')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('link', { name: 'ir para outro processo' }));
    await screen.findByRole('heading', { name: 'Processo EM-ANALI' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('falha na carga mostra erro e permite tentar de novo', async () => {
    vi.mocked(servico.buscarProcessoParaAnalise).mockRejectedValueOnce(new Error('rede'));
    abrir('devolvido');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível carregar o processo',
    );
    await userEvent.click(botao('Tentar de novo'));
    expect(await screen.findByRole('heading', { name: 'Processo DEVOLVID' })).toBeInTheDocument();
  });

  it('agrupa os documentos do processo e de cada estagiário', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    for (const grupo of ['Do processo', 'Ana Souza', 'Bia Lima']) {
      expect(screen.getByRole('region', { name: grupo })).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: '← Meus processos' })).toHaveAttribute(
      'href',
      '/gerenciamento/meus-processos',
    );
  });

  it('processo aprovado mostra os retornos da SES ao representante, sem envio nem exclusão', async () => {
    abrir('aprovado');
    expect(
      await screen.findByRole('heading', { name: 'Documentos de retorno da SES' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar retorno' })).not.toBeInTheDocument();
  });

  it('responde à SES num documento devolvido', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    const apolice = cartao(APOLICE);
    await userEvent.click(within(apolice).getByRole('button', { name: 'Responder à SES' }));
    await userEvent.type(
      within(cartao(APOLICE)).getByLabelText('Responder à SES'),
      'A nova apólice sai amanhã',
    );
    await userEvent.click(within(cartao(APOLICE)).getByRole('button', { name: 'Enviar' }));
    expect(
      await within(cartao(APOLICE)).findByText('A nova apólice sai amanhã'),
    ).toBeInTheDocument();
    expect(within(cartao(APOLICE)).getByText('Sua resposta')).toBeInTheDocument();
  });

  it('depois de trocar o arquivo, a pendência e a resposta ficam no histórico do processo', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: 'Processo DEVOLVID' });
    expect(screen.queryByRole('region', { name: 'Histórico do processo' })).not.toBeInTheDocument();

    await userEvent.click(within(cartao(APOLICE)).getByRole('button', { name: 'Responder à SES' }));
    await userEvent.type(
      within(cartao(APOLICE)).getByLabelText('Responder à SES'),
      'Segue a apólice vigente',
    );
    await userEvent.click(within(cartao(APOLICE)).getByRole('button', { name: 'Enviar' }));
    await within(cartao(APOLICE)).findByText('Segue a apólice vigente');
    await userEvent.upload(anexo(APOLICE), pdf());

    const historico = await screen.findByRole('region', { name: 'Histórico do processo' });
    const itens = within(historico).getAllByRole('listitem');
    expect(itens).toHaveLength(2);
    expect(itens[0]).toHaveTextContent(
      'Pendência · Coordenação SES (Coordenação SES) · 14/11/2026',
    );
    expect(itens[0]).toHaveTextContent('A apólice está vencida. Envie a vigente.');
    expect(itens[1]).toHaveTextContent('Resposta da UNDB · Representante UNDB');
    expect(itens[1]).toHaveTextContent('20/11/2026');
    expect(itens[1]).toHaveTextContent('Segue a apólice vigente');
    expect(within(historico).queryByRole('button')).not.toBeInTheDocument();
  });

  it('processo devolvido (pendência) não mostra a área de retorno', async () => {
    abrir('devolvido');
    await screen.findByRole('heading', { name: /Processo DEVOLVID/ });
    expect(
      screen.queryByRole('heading', { name: 'Documentos de retorno da SES' }),
    ).not.toBeInTheDocument();
  });
});
