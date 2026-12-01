// Lista canônica de valores de `auditoria.acao`. Constante no código (e não enum no
// Prisma): a coluna segue `String`, então uma ação nova não exige migration no Neon.
export const ACOES_AUDITORIA = [
  'CREATE',
  'UPDATE',
  'DELETE',
  'IMPORT_LOTE',
  // Coordenação SES registra a observação de análise (PATCH /processos/:id/analise).
  'ANALISE',
  // Mudança de status pela máquina de estados (RF-07): enviar, iniciar análise,
  // apontar pendência, aprovar. dadosAntes/dadosDepois trazem o status.
  'TRANSICAO',
  // Coordenação SES anexa documento de retorno (ofício carimbado, kit de estágio...).
  'RETORNO_COORDENACAO',
  // Ato de assinar (RF-15), uma por signatário.
  'ASSINATURA',
  // Acesso (RF-23 + LGPD), gravados com registrarAcesso(). Login com sucesso.
  'LOGIN',
  // Login recusado (e-mail inexistente ou senha errada); usuario_id fica vazio.
  'LOGIN_FALHA',
  // Limite de tentativas estourado (#34): uma linha por janela bloqueada, sem usuario_id.
  'LOGIN_BLOQUEADO',
  // Logout (#33): o refresh da sessão foi revogado.
  'LOGOUT',
  // Refresh já trocado apresentado de novo (#33): todas as sessões da conta caem.
  'REFRESH_REUTILIZADO',
  // Leitura de dados pessoais de estagiário: uma linha por estagiário exibido.
  'ACESSO',
  // URL assinada de documento gerada (abrir/baixar o PDF), logado ou pelo link de assinatura.
  'DOWNLOAD',
  // Lembrete do cron a quem ainda não assinou (sem usuário: ação do sistema).
  'LEMBRETE',
  // Contas (LGPD). Troca de senha pelo próprio usuário (nunca a senha nem o hash).
  'TROCA_SENHA',
  // Aceite do termo de uso: versão, data/hora, IP e navegador.
  'ACEITE_TERMO',
  // Coordenação SES desativa ou reativa uma conta (RF-24: ninguém é apagado).
  'INATIVACAO',
  'REATIVACAO',
] as const;

export type AcaoAuditoria = (typeof ACOES_AUDITORIA)[number];

export const ehAcaoAuditoria = (valor: unknown): valor is AcaoAuditoria =>
  typeof valor === 'string' && (ACOES_AUDITORIA as readonly string[]).includes(valor);
