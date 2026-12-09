import { useRouterState } from "@tanstack/react-router";
import { useFluxo } from "@/lib/fluxo-store";
import { TaskDialog } from "@/components/task-dialog";
import { QuickTaskModal } from "@/components/quick-task-modal";
import { IncomingCall } from "@/components/incoming-call";
import { AttentionOverlay } from "@/components/attention-overlay";
import { AlertaDeCompromisso } from "@/components/alerta-de-compromisso";
import { EmojiGigante } from "@/components/emoji-gigante";
import { ReacaoDeAvatar } from "@/components/reacao-de-avatar";
import { OutgoingCallWatcher } from "@/components/outgoing-call-watcher";
import { TractorBanner } from "@/components/tractor-banner";
import { ChatDock } from "@/components/chat-dock";
import { TaskContextMenu } from "@/components/task-context-menu";
import { TarefasAtrasadas } from "@/components/tarefas-atrasadas";
import { CommandPalette } from "@/components/command-palette";
import { ReservaDeSalaModal } from "@/components/reserva-de-sala-modal";
import { TeamDelegatePanel } from "@/components/team-delegate-panel";
import { FocusOverlay } from "@/components/focus-overlay";
import { Novidades } from "@/components/novidades";
import { PortaDoAgradecer } from "@/components/mural/agradecer";
import { PortaDoEventoDaTarefa } from "@/components/mural/tarefa-em-evento";
import { PortaDoClonarTarefa } from "@/components/clonar-tarefa";
import { PortaDoFimDaSerie } from "@/components/fim-da-serie";
import { PortaDoExcluirRecorrente } from "@/components/excluir-tarefa";
import { PortaDoWrapped } from "@/components/wrapped/porta-do-wrapped";
import { ConfeteDeAniversario } from "@/components/confete-de-aniversario";
import { Conversor } from "@/components/conversor/conversor";
import { VigiaDaEstrutura } from "@/components/estrutura/vigia-da-estrutura";
import { CONVERSOR_ABERTO } from "@/lib/estrutura-liberada";

/** Páginas que não usam o `FluxoLayout` — e não querem as janelas globais. */
const SEM_GLOBAIS = ["/login", "/convidado", "/chamada", "/conferir-dados-antigos"];

/**
 * As janelas e avisos que valem para o app inteiro — chat, chamar atenção,
 * chamada recebida, paleta, menu da tarefa, janela da tarefa…
 *
 * Moravam dentro do `FluxoLayout`, que cada página monta por conta própria:
 * a cada troca de página tudo era desmontado e montado de novo, e as
 * sondagens (avisos de 1 em 1 s, chamadas de 1,5 em 1,5 s) recomeçavam do
 * zero, com uma ida imediata ao servidor. Aqui, na raiz, elas são montadas
 * uma vez e sobrevivem à navegação (auditoria de 08/10/2026).
 */
export function GlobaisDoApp() {
  const { isAuthenticated } = useFluxo();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (!isAuthenticated) return null;
  if (SEM_GLOBAIS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  return (
    <>
      <TaskDialog />
      <QuickTaskModal />
      <IncomingCall />
      <AttentionOverlay />
      {/* Agenda travada (14/10/2026): o cartão de 30 e 10 minutos antes. */}
      <AlertaDeCompromisso />
      <EmojiGigante />
      {/* Reações do avatar (17/10/2026): o boneco de quem mandou, no meio da tela. */}
      <ReacaoDeAvatar />
      <OutgoingCallWatcher />
      <TractorBanner />
      <ChatDock />
      <TaskContextMenu />
      <TarefasAtrasadas />
      <CommandPalette />
      {/* Um só lugar montando: o calendário e a paleta também abrem este
          modal, e duas instâncias disputariam o mesmo evento. */}
      <ReservaDeSalaModal />
      <TeamDelegatePanel />
      <FocusOverlay />
      {/* "O que mudou": uma vez por pessoa, por versão — ver `novidades.tsx`. */}
      <Novidades />
      {/* "Agradecer" do Mural, aberto também pela tarefa (14/10/2026). */}
      <PortaDoAgradecer />
      <PortaDoEventoDaTarefa />
      <PortaDoClonarTarefa />
      {/* "Fim da série" (08/12/2026): concluir a última antes do "repetir até"
          pergunta se a série continua — ver `fim-da-serie.tsx`. */}
      <PortaDoFimDaSerie />
      {/* Excluir uma recorrente (09/12/2026): só esta ou a série toda — ver `excluir-tarefa.tsx`. */}
      <PortaDoExcluirRecorrente />
      {/* Wrapped do mês (19/10/2026): abre sozinho no dia 1º (06:30) — ver `porta-do-wrapped.tsx`. */}
      <PortaDoWrapped />
      <ConfeteDeAniversario />
      {/* Conversor de arquivos (04/11/2026): Ctrl segurado, raio, barra lateral,
          Ctrl+K e arrastar arquivo para a janela — ver `conversor/conversor.tsx`. */}
      {CONVERSOR_ABERTO && <Conversor />}
      {/* Estrutura do dia (Parte A): lê a cobrança a cada 5 min para o card do Início e o
          lembrete do Pack. Só liga para quem tem permissão e equipe — ver `vigia-da-estrutura.tsx`. */}
      <VigiaDaEstrutura />
    </>
  );
}
