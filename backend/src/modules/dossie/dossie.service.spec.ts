import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PDFDocument } from 'pdf-lib';
import { Perfil, StatusProcesso } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { StorageService } from '../../storage/storage.service.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';
import { DossieService } from './dossie.service.js';
import { renderizarCapaDossie, renderizarEvidencias } from './paginas-dossie.js';

const COORDENACAO = { id: 'coord', perfil: Perfil.COORDENACAO_SES, ip: '10.0.0.1' };
const REPRESENTANTE = {
  id: 'rep',
  perfil: Perfil.REPRESENTANTE_UNDB,
  instituicao: 'UNDB',
  ip: '10.0.0.2',
};

function processoCompleto(status: StatusProcesso = StatusProcesso.concluido) {
  return {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    status,
    criadoEm: new Date('2026-10-01T10:00:00.000Z'),
    atualizadoEm: new Date('2026-11-15T14:30:00.000Z'),
    estagiarios: [
      { id: 'e1', nome: 'Ana Souza' },
      { id: 'e2', nome: 'Bia Lima' },
    ],
    documentos: [
      {
        id: 'd1',
        storageKey: 'processos/aaa/tce/ana.pdf',
        hashSha256: 'a'.repeat(64),
        codigoValidacao: '7K3M9QX2HV4T',
        estagiarioId: 'e1',
        signatarios: [
          {
            papel: 'REPRESENTANTE_UNDB',
            nome: 'Rep UNDB',
            assinatura: {
              assinadoEm: new Date('2026-11-10T10:00:00.000Z'),
              metodo: 'SENHA',
              ip: '192.168.1.1',
              userAgent: 'Mozilla/5.0 Chrome',
              hashSha256: 'a'.repeat(64),
            },
          },
          {
            papel: 'ESTAGIARIO',
            nome: 'Ana Souza',
            assinatura: {
              assinadoEm: new Date('2026-11-12T14:00:00.000Z'),
              metodo: 'OTP',
              ip: '10.0.0.5',
              userAgent: 'Mozilla/5.0 Firefox',
              hashSha256: 'a'.repeat(64),
            },
          },
        ],
      },
      {
        id: 'd2',
        storageKey: 'processos/aaa/tce/bia.pdf',
        hashSha256: 'b'.repeat(64),
        codigoValidacao: 'XYZW1234ABCD',
        estagiarioId: 'e2',
        signatarios: [
          {
            papel: 'ESTAGIARIO',
            nome: 'Bia Lima',
            assinatura: {
              assinadoEm: new Date('2026-11-15T14:30:00.000Z'),
              metodo: 'OTP',
              ip: '10.0.0.6',
              userAgent: 'Mozilla/5.0 Safari',
              hashSha256: 'b'.repeat(64),
            },
          },
        ],
      },
    ],
  };
}

async function pdfMinimo(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return Buffer.from(await doc.save());
}

function montar() {
  const prisma = {
    processo: {
      findFirst: vi.fn().mockResolvedValue(processoCompleto()),
    },
  } as unknown as PrismaService;

  const storage = {
    baixar: vi.fn(async () => pdfMinimo()),
  } as unknown as StorageService;

  const auditoria = {
    registrarAcesso: vi.fn(),
  } as unknown as AuditoriaService;

  const config = {
    get: vi.fn((nome: string) => {
      const valores: Record<string, string> = {
        TCE_IE_NOME: 'UNDB',
        FRONTEND_URL: 'https://ses.exemplo.com',
        CHROMIUM_PATH: '',
      };
      return valores[nome];
    }),
  } as unknown as ConfigService;

  const servico = new DossieService(prisma, storage, auditoria, config);

  // Substituir renderizarHtmls para não precisar do Chromium nos testes.
  servico.renderizarHtmls = vi.fn(async (htmls: string[]) => {
    const pdfs: Buffer[] = [];
    for (const _html of htmls) {
      pdfs.push(await pdfMinimo());
    }
    return pdfs;
  });

  return { servico, prisma, storage, auditoria, config };
}

describe('DossieService', () => {
  it('recusa se o perfil não for COORDENACAO_SES', async () => {
    const { servico } = montar();
    await expect(servico.gerar('p1', REPRESENTANTE)).rejects.toThrow(ForbiddenException);
  });

  it('recusa com 404 se o processo não existir', async () => {
    const { servico, prisma } = montar();
    vi.mocked(prisma.processo.findFirst).mockResolvedValue(null);
    await expect(servico.gerar('p1', COORDENACAO)).rejects.toThrow(NotFoundException);
  });

  it('recusa com 409 se o processo não estiver concluído', async () => {
    const { servico, prisma } = montar();
    vi.mocked(prisma.processo.findFirst).mockResolvedValue(
      processoCompleto(StatusProcesso.aguardando_assinaturas) as never,
    );
    await expect(servico.gerar('p1', COORDENACAO)).rejects.toThrow(ConflictException);
    try {
      await servico.gerar('p1', COORDENACAO);
    } catch (e) {
      expect((e as ConflictException).getResponse()).toMatchObject({
        erro: 'processo_nao_concluido',
      });
    }
  });

  it('gera o dossiê com capa + TCEs + evidências e registra auditoria', async () => {
    const { servico, storage, auditoria } = montar();
    const resultado = await servico.gerar('p1', COORDENACAO);

    expect(resultado.nomeArquivo).toBe('Dossie-AAAAAAAA.pdf');
    expect(resultado.buffer).toBeInstanceOf(Buffer);
    expect(resultado.buffer.length).toBeGreaterThan(0);

    // Baixou 2 TCEs do storage.
    expect(storage.baixar).toHaveBeenCalledTimes(2);

    // Renderizou 3 HTMLs: capa + 2 páginas de evidências.
    expect(servico.renderizarHtmls).toHaveBeenCalledTimes(1);
    const htmls = vi.mocked(servico.renderizarHtmls).mock.calls[0][0];
    expect(htmls).toHaveLength(3);

    // Auditoria de download.
    expect(auditoria.registrarAcesso).toHaveBeenCalledWith(
      COORDENACAO,
      expect.objectContaining({
        acao: 'DOWNLOAD',
        entidade: 'processo',
        dadosDepois: expect.objectContaining({ tipo: 'dossie' }),
      }),
    );
  });

  it('o PDF resultante pode ser carregado pelo pdf-lib', async () => {
    const { servico } = montar();
    const { buffer } = await servico.gerar('p1', COORDENACAO);
    const doc = await PDFDocument.load(buffer);
    // capa (1p) + tce1 (1p) + evidências1 (1p) + tce2 (1p) + evidências2 (1p) = 5
    expect(doc.getPageCount()).toBe(5);
  });
});

describe('renderizarCapaDossie', () => {
  it('inclui o número do processo e os estagiários', () => {
    const html = renderizarCapaDossie({
      numero: 'AAAAAAAA',
      ieNome: 'UNDB',
      criadoEm: new Date('2026-10-01T10:00:00.000Z'),
      concluidoEm: new Date('2026-11-15T14:30:00.000Z'),
      estagiarios: ['Ana Souza', 'Bia Lima'],
      totalTces: 2,
    });
    expect(html).toContain('AAAAAAAA');
    expect(html).toContain('Ana Souza');
    expect(html).toContain('Bia Lima');
    expect(html).toContain('UNDB');
  });
});

describe('renderizarEvidencias', () => {
  it('inclui o código de validação formatado e a URL', () => {
    const html = renderizarEvidencias(
      {
        estagiarioNome: 'Ana Souza',
        codigoValidacao: '7K3M9QX2HV4T',
        hashSha256: 'a'.repeat(64),
        signatarios: [
          {
            nome: 'Rep UNDB',
            papel: 'Representante da IE',
            assinadoEm: new Date('2026-11-10T10:00:00.000Z'),
            metodo: 'Senha (login autenticado)',
            ip: '192.168.1.1',
            userAgent: 'Mozilla/5.0',
            hashSha256: 'a'.repeat(64),
          },
        ],
      },
      'https://ses.exemplo.com',
    );
    expect(html).toContain('7K3M-9QX2-HV4T');
    expect(html).toContain('https://ses.exemplo.com/validar/7K3M-9QX2-HV4T');
    expect(html).toContain('Ana Souza');
    expect(html).toContain('Rep UNDB');
    expect(html).toContain('a'.repeat(64));
  });

  it('não expõe CPF — o HTML não contém o campo', () => {
    const html = renderizarEvidencias(
      {
        estagiarioNome: 'Ana Souza',
        codigoValidacao: null,
        hashSha256: 'a'.repeat(64),
        signatarios: [],
      },
      'https://ses.exemplo.com',
    );
    // Não deve conter CPF em nenhum formato.
    expect(html).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
    expect(html).not.toMatch(/\d{11}/);
  });
});
