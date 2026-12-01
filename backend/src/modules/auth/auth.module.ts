import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OPCOES_DO_LIMITE } from './limite-tentativas.guard.js';

@Module({
  // global: o JwtService fica disponível nos outros módulos que usam o JwtAuthGuard.
  // Sem segredo padrão de propósito: cada chamada informa qual segredo usar (access ou refresh).
  // O ThrottlerModule só guarda a contagem: o limite vale onde há @UseGuards (login e refresh).
  imports: [
    JwtModule.register({ global: true }),
    ThrottlerModule.forRoot(OPCOES_DO_LIMITE),
    AuditoriaModule,
  ],
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
