import {
  FilePlus2,
  FileText,
  FolderOpen,
  House,
  PenLine,
  Pen,
  Settings,
  User,
  type LucideIcon,
} from 'lucide-react';
import type { Perfil } from '../types/auth.ts';
import { ACCESS } from './permissions.ts';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  // Perfis que veem o item. Omitido = todo usuário autenticado.
  perfis?: Perfil[];
}

export interface NavSection {
  label?: string;
  items: NavItem[];
}

// Fonte única do menu lateral. Os perfis vêm de ACCESS para o menu nunca mostrar um link
// que a rota bloqueia (nem esconder um que ela permite).
export const NAV_SECTIONS: NavSection[] = [
  {
    items: [{ to: '/dashboard', label: 'Início', icon: House }],
  },
  {
    label: 'Gerenciamento',
    // Itens do REPRESENTANTE_UNDB (RF-02 — envio de ofícios e pacotes) entram na Sprint 1
    // em navigation.ts e App.tsx.
    items: [
      {
        to: '/gerenciamento/novo-processo',
        label: 'Novo processo',
        icon: FilePlus2,
        perfis: ACCESS.novoProcesso,
      },
      {
        to: '/gerenciamento/processos',
        label: 'Processos',
        icon: FolderOpen,
        perfis: ACCESS.listaProcessos,
      },
      {
        to: '/gerenciamento/meus-processos',
        label: 'Meus processos',
        icon: FolderOpen,
        perfis: ACCESS.meusProcessos,
      },
      {
        to: '/gerenciamento/analise-oficios',
        label: 'Análise de Ofícios',
        icon: FileText,
        perfis: ACCESS.analiseOficios,
      },
      {
        to: '/gerenciamento/minhas-assinaturas',
        label: 'Minhas assinaturas',
        icon: PenLine,
        perfis: ACCESS.minhasAssinaturas,
      },
      {
        to: '/gerenciamento/assinatura-termos',
        label: 'Assinatura de Termos',
        icon: Pen,
        perfis: ACCESS.assinaturaTermos,
      },
    ],
  },
  {
    label: 'Administração',
    items: [
      {
        to: '/administracao/usuarios',
        label: 'Usuários',
        icon: User,
        perfis: ACCESS.administracao,
      },
      {
        to: '/administracao/configuracoes',
        label: 'Configurações',
        icon: Settings,
        perfis: ACCESS.administracao,
      },
    ],
  },
];

export const PERFIL_LABEL: Record<Perfil, string> = {
  COORDENACAO_SES: 'Coordenação SES',
  REPRESENTANTE_UNDB: 'Representante da IES',
};

/** Menu do perfil: remove itens sem permissão e seções que ficaram vazias. */
export function navFor(perfil: Perfil): NavSection[] {
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => !item.perfis || item.perfis.includes(perfil)),
  })).filter((section) => section.items.length > 0);
}

/** Iniciais para o avatar, a partir do e-mail (o usuário ainda não tem nome no cadastro). */
export function initialsFromEmail(email: string): string {
  const parts = email
    .split('@')[0]
    .split(/[._-]+/)
    .filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}
