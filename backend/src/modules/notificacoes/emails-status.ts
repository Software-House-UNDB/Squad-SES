import type { MensagemEmail } from '../../email/email.types.js';

// E-mails de mudança de status do processo para o representante da UNDB
// (fluxo #19 do Figma). Texto puro, no mesmo padrão de assinaturas/emails.ts:
// a troca por HTML (fora do MVP) fica aqui, sem mexer em quem dispara.
type Conteudo = Omit<MensagemEmail, 'para'>;

export type DadosEmailStatus = {
  nome: string;
  // Link direto para o processo na tela do representante.
  url: string;
  enviadoEm: Date | null;
  estagiarios: number;
};

// O Maranhão usa o fuso de Fortaleza (UTC-3, sem horário de verão).
const data = (valor: Date) => valor.toLocaleDateString('pt-BR', { timeZone: 'America/Fortaleza' });

// "O processo de documentação de estágio enviado em 30/11/2026, com 3 estagiários,"
function identificacao({ enviadoEm, estagiarios }: DadosEmailStatus): string {
  const quando = enviadoEm ? ` enviado em ${data(enviadoEm)}` : '';
  const quantos = estagiarios === 1 ? '1 estagiário' : `${estagiarios} estagiários`;
  return `O processo de documentação de estágio${quando}, com ${quantos},`;
}

const RODAPE = [
  '',
  'Esta é uma mensagem automática do sistema de estágios da SES-MA. Não responda.',
];

export function emailProcessoPendencia(
  dados: DadosEmailStatus & { motivo: string | null },
): Conteudo {
  return {
    assunto: 'Processo de estágio devolvido com pendência',
    texto: [
      `Olá, ${dados.nome}.`,
      '',
      `${identificacao(dados)} foi devolvido pela coordenação de estágios da SES-MA ` +
        'com pendência.',
      '',
      ...(dados.motivo ? ['Motivo informado pela coordenação:', dados.motivo, ''] : []),
      'Confira também os comentários nos documentos, faça as correções e reenvie o processo:',
      dados.url,
      ...RODAPE,
    ].join('\n'),
  };
}

// Lembrete do cron (L67): o processo segue em pendência sem reenvio.
export function emailLembretePendencia(
  dados: DadosEmailStatus & { pendenciaEm: Date; motivo: string | null },
): Conteudo {
  return {
    assunto: 'Lembrete: processo de estágio aguardando correção',
    texto: [
      `Olá, ${dados.nome}.`,
      '',
      `${identificacao(dados)} foi devolvido com pendência em ${data(dados.pendenciaEm)} ` +
        'e ainda não foi reenviado à coordenação de estágios da SES-MA.',
      '',
      ...(dados.motivo ? ['Motivo informado pela coordenação:', dados.motivo, ''] : []),
      'Confira os comentários nos documentos, faça as correções e reenvie o processo:',
      dados.url,
      ...RODAPE,
    ].join('\n'),
  };
}

export function emailProcessoAprovado(dados: DadosEmailStatus): Conteudo {
  return {
    assunto: 'Processo de estágio aprovado pela SES-MA',
    texto: [
      `Olá, ${dados.nome}.`,
      '',
      `${identificacao(dados)} foi aprovado pela coordenação de estágios da SES-MA.`,
      '',
      'Próximos passos: a coordenação gera os Termos de Compromisso de Estágio (TCE) e ' +
        'os envia para assinatura. Cada signatário recebe as instruções por e-mail.',
      '',
      `Acompanhe o processo em: ${dados.url}`,
      ...RODAPE,
    ].join('\n'),
  };
}

export function emailProcessoConcluido(dados: DadosEmailStatus): Conteudo {
  return {
    assunto: 'Processo de estágio concluído',
    texto: [
      `Olá, ${dados.nome}.`,
      '',
      `${identificacao(dados)} foi concluído: todas as assinaturas dos Termos de ` +
        'Compromisso de Estágio (TCE) foram coletadas.',
      '',
      `Acompanhe o processo em: ${dados.url}`,
      ...RODAPE,
    ].join('\n'),
  };
}
