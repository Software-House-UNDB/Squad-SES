import { Injectable, NotFoundException } from '@nestjs/common';
import { conflito } from '../../common/conflito.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { revogarSessoes } from '../auth/sessoes.js';
import type { UsuarioAutenticado } from '../auth/usuario-atual.decorator.js';
import { TERMO_USO_VERSAO } from '../auth/termo-uso.js';
import type { ListarUsuariosDto } from './dto/listar-usuarios.dto.js';

// O que a tela de usuários (Figma #16) mostra. Nunca o senhaHash.
const CAMPOS = {
  id: true,
  nome: true,
  email: true,
  perfil: true,
  instituicao: true,
  ativo: true,
  senhaTemporaria: true,
  termoVersao: true,
  termoAceitoEm: true,
  criadoEm: true,
} as const;

/**
 * Contas do sistema, para a coordenação SES (RF-24 + LGPD). Ninguém é apagado:
 * a conta é desativada, deixa de entrar e de renovar a sessão, e o histórico
 * (processos, assinaturas, auditoria) continua apontando para ela.
 */
@Injectable()
export class UsuariosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async listar(filtro: ListarUsuariosDto, usuario: UsuarioAutenticado) {
    const usuarios = await this.prisma.usuario.findMany({
      where: { ativo: filtro.ativo, perfil: filtro.perfil },
      select: CAMPOS,
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
    });
    // E-mail é dado pessoal (RF-23): uma linha por conta exibida, só com ids.
    await this.auditoria.registrarAcesso(
      usuario,
      usuarios.map(({ id }) => ({ acao: 'ACESSO', entidade: 'usuario', entidadeId: id })),
    );
    return usuarios.map((u) => ({ ...u, termoPendente: u.termoVersao !== TERMO_USO_VERSAO }));
  }

  async inativar(id: string, usuario: UsuarioAutenticado) {
    // Sem isso a coordenação poderia ficar sem ninguém para reativar as contas.
    if (id === usuario.id) {
      throw conflito('auto_inativacao', 'Você não pode desativar a própria conta');
    }
    return this.mudarSituacao(id, false, usuario);
  }

  async reativar(id: string, usuario: UsuarioAutenticado) {
    return this.mudarSituacao(id, true, usuario);
  }

  // Idempotente: repetir o pedido devolve a conta como está, sem nova linha na auditoria.
  private mudarSituacao(id: string, ativo: boolean, usuario: UsuarioAutenticado) {
    return this.prisma.$transaction(async (tx) => {
      const atual = await tx.usuario.findUnique({ where: { id }, select: CAMPOS });
      if (!atual) throw new NotFoundException('Usuário não encontrado');
      if (atual.ativo === ativo) return this.saida(atual);

      const novo = await tx.usuario.update({ where: { id }, data: { ativo }, select: CAMPOS });
      // Conta desativada perde as sessões: reativar não ressuscita refresh antigo (#33).
      if (!ativo) await revogarSessoes(tx, id, 'inativacao');
      await this.auditoria.registrar(tx, usuario, {
        acao: ativo ? 'REATIVACAO' : 'INATIVACAO',
        entidade: 'usuario',
        entidadeId: id,
        dadosAntes: { ativo: atual.ativo },
        dadosDepois: { ativo },
      });
      return this.saida(novo);
    });
  }

  private saida<T extends { termoVersao: string | null }>(u: T) {
    return { ...u, termoPendente: u.termoVersao !== TERMO_USO_VERSAO };
  }
}
