import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { Perfil } from '../../../generated/prisma/enums.js';

export class ListarUsuariosDto {
  @ApiPropertyOptional({ description: 'true: só ativas; false: só desativadas. Omitido: todas.' })
  @IsOptional()
  // Query string chega como texto: "true"/"false" viram booleano; o resto falha no @IsBoolean.
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean({ message: 'ativo deve ser true ou false' })
  ativo?: boolean;

  @ApiPropertyOptional({ enum: Perfil })
  @IsOptional()
  @IsEnum(Perfil, { message: 'perfil inválido' })
  perfil?: Perfil;
}
