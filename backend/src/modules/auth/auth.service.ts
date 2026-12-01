import {
  BadRequestException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { randomUUID } from 'node:crypto';
import { conflito } from '../../common/conflito.js';
import type { Prisma, Usuario } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import type { TokenPayload, Tokens } from './auth.types.js';
import type { AceitarTermoDto } from './dto/aceitar-termo.dto.js';
import type { LoginDto } from './dto/login.dto.js';
import type { RefreshDto } from './dto/refresh.dto.js';
import type { TrocarSenhaDto } from './dto/trocar-senha.dto.js';
import { revogarSessoes, TOLERANCIA_ROTACAO_MS } from './sessoes.js';
import { TERMO_USO_VERSAO } from './termo-uso.js';
import type { UsuarioAutenticado } from './usuario-atual.decorator.js';

type Validade = JwtSignOptions['expiresIn'];

const SESSAO_EXPIRADA = 'Sessão expirada, faça login novamente';

// Origem da requisição, para a trilha de auditoria (RF-23).
export type OrigemLogin = { ip?: string; userAgent?: string };

type UsuarioDaSessao = Pick<
  Usuario,
  'id' | 'email' | 'perfil' | 'instituicao' | 'senhaTemporaria' | 'termoVersao'
>;

const termoPendente = (usuario: Pick<Usuario, 'termoVersao'>) =>
  usuario.termoVersao !== TERMO_USO_VERSAO;

function usuarioInativo() {
  return new ForbiddenException({
    statusCode: HttpStatus.FORBIDDEN,
    error: 'Forbidden',
    message: 'Conta desativada. Procure a coordenação SES.',
    erro: 'usuario_inativo',
  });
}

@Injectable()
export class AuthService {
  private readonly accessSecret: string;
  private readonly refreshSecret: string;
  private readonly accessValidade: Validade;
  private readonly refreshValidade: Validade;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService,
    private readonly auditoria: AuditoriaService,
  ) {
    // getOrThrow: sem os segredos o servidor nem sobe, em vez de falhar só no primeiro login.
    this.accessSecret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.refreshSecret = config.getOrThrow<string>('JWT_REFRESH_SECRET');
    this.accessValidade = config.get<string>('JWT_ACCESS_EXPIRES_IN', '15m') as Validade;
    this.refreshValidade = config.get<string>('JWT_REFRESH_EXPIRES_IN', '7d') as Validade;
  }

  async login(dto: LoginDto, origem: OrigemLogin = {}) {
    const usuario = await this.prisma.usuario.findUnique({ where: { email: dto.email } });

    // Mesma resposta para e-mail inexistente e senha errada: não revela quais e-mails têm conta.
    // O motivo real fica só na auditoria, que nenhum cliente da API lê.
    const senhaConfere = usuario ? await verify(usuario.senhaHash, dto.senha) : false;
    if (!usuario || !senhaConfere || !usuario.ativo) {
      await this.auditoria.registrarAcesso(
        { ip: origem.ip },
        {
          acao: 'LOGIN_FALHA',
          entidade: 'usuario',
          // E-mail sem conta não tem id: fica o e-mail tentado, para achar força bruta.
          entidadeId: usuario?.id ?? dto.email,
          dadosDepois: {
            email: dto.email,
            motivo: !usuario
              ? 'usuario_inexistente'
              : !senhaConfere
                ? 'senha_incorreta'
                : 'usuario_inativo',
            userAgent: origem.userAgent,
          },
        },
      );
      // Só quem acertou a senha fica sabendo que a conta foi desativada.
      if (usuario && senhaConfere) throw usuarioInativo();
      throw new UnauthorizedException('E-mail ou senha inválidos');
    }
    await this.auditoria.registrarAcesso(
      { id: usuario.id, ip: origem.ip },
      {
        acao: 'LOGIN',
        entidade: 'usuario',
        entidadeId: usuario.id,
        dadosDepois: { userAgent: origem.userAgent },
      },
    );
    // Faxina: refresh vencido não serve nem para detectar reuso (o JWT já é recusado).
    await this.prisma.refreshToken.deleteMany({
      where: { usuarioId: usuario.id, expiraEm: { lt: new Date() } },
    });
    return this.sessao(usuario);
  }

  /**
   * Troca o refresh por um par novo e revoga o antigo (rotação, #33). Refresh
   * sem linha no banco (emitido antes da tabela) ou já revogado: 401. Se um
   * refresh já trocado volta depois da tolerância, alguém guardou uma cópia:
   * todas as sessões da pessoa caem e ela precisa entrar de novo.
   */
  async refresh(dto: RefreshDto, origem: OrigemLogin = {}): Promise<Tokens> {
    const payload = await this.jwt
      .verifyAsync<TokenPayload>(dto.refreshToken, {
        secret: this.refreshSecret,
        algorithms: ['HS256'],
      })
      .catch(() => {
        throw new UnauthorizedException(SESSAO_EXPIRADA);
      });
    const jti = payload.jti;
    if (!jti) throw new UnauthorizedException(SESSAO_EXPIRADA);

    // Relê o usuário: se ele foi desativado ou mudou de perfil, isso já vale no token novo.
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        perfil: true,
        instituicao: true,
        ativo: true,
        senhaTemporaria: true,
        termoVersao: true,
      },
    });
    if (!usuario?.ativo) throw new UnauthorizedException(SESSAO_EXPIRADA);

    const tokens = await this.prisma.$transaction(async (tx) => {
      const agora = new Date();
      // Condicional: de dois pedidos simultâneos com o mesmo refresh, só um troca.
      const { count } = await tx.refreshToken.updateMany({
        where: { jti, usuarioId: usuario.id, revogadoEm: null, expiraEm: { gt: agora } },
        data: { revogadoEm: agora, motivoRevogacao: 'rotacao' },
      });
      return count === 1 ? this.gerarTokens(this.payloadDe(usuario), tx) : null;
    });
    if (tokens) return tokens;

    await this.detectarReuso(jti, usuario.id, origem);
    throw new UnauthorizedException(SESSAO_EXPIRADA);
  }

  /**
   * Logout (#33): revoga o refresh da sessão. Sempre 204, mesmo com token
   * inválido, vencido ou já revogado: quem sai não precisa saber o motivo.
   * Público, porque o access token pode já ter vencido na hora de sair.
   */
  async logout(dto: RefreshDto, origem: OrigemLogin = {}): Promise<void> {
    const payload = await this.jwt
      .verifyAsync<TokenPayload>(dto.refreshToken, {
        secret: this.refreshSecret,
        algorithms: ['HS256'],
        ignoreExpiration: true,
      })
      .catch(() => null);
    if (!payload?.jti) return;

    const { count } = await this.prisma.refreshToken.updateMany({
      where: { jti: payload.jti, usuarioId: payload.sub, revogadoEm: null },
      data: { revogadoEm: new Date(), motivoRevogacao: 'logout' },
    });
    if (count === 0) return;
    await this.auditoria.registrarAcesso(
      { id: payload.sub, ip: origem.ip },
      {
        acao: 'LOGOUT',
        entidade: 'usuario',
        entidadeId: payload.sub,
        dadosDepois: { userAgent: origem.userAgent },
      },
    );
  }

  private async detectarReuso(jti: string, usuarioId: string, origem: OrigemLogin) {
    const anterior = await this.prisma.refreshToken.findUnique({ where: { jti } });
    if (anterior?.usuarioId !== usuarioId || anterior.motivoRevogacao !== 'rotacao') return;
    const trocadoHa = Date.now() - (anterior.revogadoEm?.getTime() ?? 0);
    if (trocadoHa < TOLERANCIA_ROTACAO_MS) return;

    const encerradas = await revogarSessoes(this.prisma, usuarioId, 'reuso');
    await this.auditoria.registrarAcesso(
      { id: usuarioId, ip: origem.ip },
      {
        acao: 'REFRESH_REUTILIZADO',
        entidade: 'usuario',
        entidadeId: usuarioId,
        dadosDepois: {
          jti,
          trocadoEm: anterior.revogadoEm,
          sessoesEncerradas: encerradas,
          userAgent: origem.userAgent,
        },
      },
    );
  }

  // Versão do termo de uso em vigor, para a tela mostrar e devolver no aceite.
  termoUso() {
    return { versao: TERMO_USO_VERSAO };
  }

  /**
   * Primeiro acesso (L92) ou troca voluntária. Confere a senha atual, grava a
   * nova e tira a marca de senha provisória. Devolve uma sessão nova, já sem o
   * primeiro acesso pendente se o termo também estiver aceito.
   * Erros em 400, e não 401: 401 faz o frontend encerrar a sessão.
   */
  async trocarSenha(dto: TrocarSenhaDto, autor: UsuarioAutenticado, origem: OrigemLogin = {}) {
    const usuario = await this.buscarAtivo(autor.id);
    if (!(await verify(usuario.senhaHash, dto.senhaAtual))) {
      throw new BadRequestException({
        erro: 'senha_atual_incorreta',
        message: 'A senha atual não confere',
      });
    }
    if (dto.novaSenha === dto.senhaAtual) {
      throw new BadRequestException({
        erro: 'senha_repetida',
        message: 'A nova senha precisa ser diferente da atual',
      });
    }

    const senhaHash = await hash(dto.novaSenha);
    const antes = { senhaTemporaria: usuario.senhaTemporaria };
    const atualizado = await this.prisma.$transaction(async (tx) => {
      const novo = await tx.usuario.update({
        where: { id: usuario.id },
        data: { senhaHash, senhaTemporaria: false },
      });
      // Nunca a senha nem o hash: só o fato e de onde veio.
      await this.auditoria.registrar(
        tx,
        { id: usuario.id, ip: origem.ip },
        {
          acao: 'TROCA_SENHA',
          entidade: 'usuario',
          entidadeId: usuario.id,
          dadosAntes: antes,
          dadosDepois: { senhaTemporaria: false, userAgent: origem.userAgent },
        },
      );
      // Senha nova encerra as outras sessões; esta recebe um par novo logo abaixo.
      await revogarSessoes(tx, usuario.id, 'troca_senha');
      return novo;
    });
    return this.sessao(atualizado);
  }

  /**
   * Aceite do termo de uso (LGPD). A tela manda a versão que mostrou; se não
   * for a vigente, responde 409 `termo_desatualizado` e ela recarrega o texto.
   * Versão e data ficam no usuário e na auditoria (com IP e navegador).
   */
  async aceitarTermo(dto: AceitarTermoDto, autor: UsuarioAutenticado, origem: OrigemLogin = {}) {
    if (dto.versao !== TERMO_USO_VERSAO) {
      throw conflito(
        'termo_desatualizado',
        `O termo de uso vigente é a versão ${TERMO_USO_VERSAO}; recarregue a página`,
      );
    }
    const usuario = await this.buscarAtivo(autor.id);
    const aceitoEm = new Date();
    const antes = { termoVersao: usuario.termoVersao, termoAceitoEm: usuario.termoAceitoEm };
    const atualizado = await this.prisma.$transaction(async (tx) => {
      const novo = await tx.usuario.update({
        where: { id: usuario.id },
        data: { termoVersao: TERMO_USO_VERSAO, termoAceitoEm: aceitoEm },
      });
      await this.auditoria.registrar(
        tx,
        { id: usuario.id, ip: origem.ip },
        {
          acao: 'ACEITE_TERMO',
          entidade: 'usuario',
          entidadeId: usuario.id,
          dadosAntes: antes,
          dadosDepois: {
            termoVersao: TERMO_USO_VERSAO,
            termoAceitoEm: aceitoEm,
            userAgent: origem.userAgent,
          },
        },
      );
      return novo;
    });
    return this.sessao(atualizado);
  }

  // Token de quem foi desativado ainda vale até expirar (15 min): as ações de
  // conta conferem de novo no banco.
  private async buscarAtivo(id: string) {
    const usuario = await this.prisma.usuario.findUnique({ where: { id } });
    if (!usuario) throw new UnauthorizedException(SESSAO_EXPIRADA);
    if (!usuario.ativo) throw usuarioInativo();
    return usuario;
  }

  private async sessao(usuario: UsuarioDaSessao) {
    const tokens = await this.gerarTokens(this.payloadDe(usuario));
    return {
      ...tokens,
      // Nunca devolver o senhaHash: só os campos que o frontend usa.
      usuario: {
        id: usuario.id,
        email: usuario.email,
        perfil: usuario.perfil,
        instituicao: usuario.instituicao,
        // Primeiro acesso (Figma #16): a tela pede a troca de senha e/ou o aceite.
        senhaTemporaria: usuario.senhaTemporaria,
        termoPendente: termoPendente(usuario),
      },
    };
  }

  private payloadDe(
    usuario: Pick<Usuario, 'id' | 'perfil' | 'instituicao' | 'senhaTemporaria' | 'termoVersao'>,
  ): TokenPayload {
    return {
      sub: usuario.id,
      perfil: usuario.perfil,
      instituicao: usuario.instituicao,
      primeiroAcesso: usuario.senhaTemporaria || termoPendente(usuario),
    };
  }

  // Os dois tokens levam o mesmo conteúdo, mas são assinados com segredos diferentes:
  // um refresh token não serve para acessar rotas, e um access token não serve para renovar.
  // O refresh leva ainda um jti, registrado no banco para poder ser revogado (#33).
  private async gerarTokens(
    payload: TokenPayload,
    cliente: Pick<Prisma.TransactionClient, 'refreshToken'> = this.prisma,
  ): Promise<Tokens> {
    const jti = randomUUID();
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: this.accessSecret,
        expiresIn: this.accessValidade,
        algorithm: 'HS256',
      }),
      this.jwt.signAsync(payload, {
        secret: this.refreshSecret,
        expiresIn: this.refreshValidade,
        algorithm: 'HS256',
        jwtid: jti,
      }),
    ]);
    const { exp } = this.jwt.decode<{ exp: number }>(refreshToken);
    await cliente.refreshToken.create({
      data: { jti, usuarioId: payload.sub, expiraEm: new Date(exp * 1000) },
    });
    return { accessToken, refreshToken };
  }
}
