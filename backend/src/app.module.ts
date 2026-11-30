import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ProcessosModule } from './modules/processos/processos.module.js';
import { DocumentosModule } from './modules/documentos/documentos.module.js';
import { AssinaturasModule } from './modules/assinaturas/assinaturas.module.js';
import { AuditoriaModule } from './modules/auditoria/auditoria.module.js';
import { ComentariosModule } from './modules/comentarios/comentarios.module.js';
import { DossieModule } from './modules/dossie/dossie.module.js';
import { TceModule } from './modules/tce/tce.module.js';
import { LembretesModule } from './modules/lembretes/lembretes.module.js';
import { UsuariosModule } from './modules/usuarios/usuarios.module.js';
import { HealthController } from './health/health.controller.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    AuthModule,
    ProcessosModule,
    DocumentosModule,
    ComentariosModule,
    AssinaturasModule,
    AuditoriaModule,
    DossieModule,
    TceModule,
    LembretesModule,
    UsuariosModule,
  ],
  controllers: [AppController, HealthController],
  providers: [AppService],
})
export class AppModule {}
