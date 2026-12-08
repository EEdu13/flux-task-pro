import { History, Repeat, Sparkles } from "lucide-react";
import { useFluxo } from "@/lib/fluxo-store";
import type { Task } from "@/lib/fluxo-types";
import {
  ehProximaRepeticao,
  packDeOutroDia,
  rotuloDoDiaPassado,
  rotuloDoVencimento,
} from "@/lib/selos-da-recorrencia";

/**
 * "Nova · chegou hoje 13/10" no próprio cartão (pedido do usuário,
 * 13/10/2026). Substitui a seção "Chegaram pra hoje" do Meu pack: em vez de
 * uma lista à parte, a tarefa recém-chegada se destaca onde ela já está.
 *
 * Nova = criada HOJE por outra pessoa (quem cria para si mesmo não "recebe"
 * nada). Amanhã ela já não é mais nova e o selo some sozinho.
 */
export function chegouHoje(t: Pick<Task, "createdAt" | "createdBy">, euId: string): boolean {
  if (!t.createdAt || t.createdBy === euId) return false;
  const criada = new Date(t.createdAt);
  const hoje = new Date();
  return (
    criada.getFullYear() === hoje.getFullYear() &&
    criada.getMonth() === hoje.getMonth() &&
    criada.getDate() === hoje.getDate()
  );
}

/**
 * O selo de chegada do cartão. A próxima repetição de uma recorrente (fora do
 * pack, nascida hoje ao concluir a anterior) ganha o seu, no lugar do "Nova"
 * (08/12/2026): ela também chegou hoje, mas o que a pessoa precisa saber é que
 * não é a mesma que acabou de concluir.
 */
export function SeloNova({ task, className = "" }: { task: Task; className?: string }) {
  const { currentUser, tasks } = useFluxo();
  if (task.status === "concluida") return null;
  if (ehProximaRepeticao(task, tasks)) {
    return <SeloProximaRepeticao task={task} className={className} />;
  }
  if (!chegouHoje(task, currentUser.id)) return null;
  const dia = new Date(task.createdAt).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 normal-case tracking-normal ${className}`}
      title={`Chegou hoje, ${dia}`}
    >
      <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wide text-white shadow-sm">
        <Sparkles className="h-2.5 w-2.5" /> Nova
      </span>
      <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
        chegou hoje {dia}
      </span>
    </span>
  );
}

/** "↻ Próxima repetição · vence amanhã": vale só no dia em que nasceu. */
function SeloProximaRepeticao({ task, className }: { task: Task; className: string }) {
  const vence = rotuloDoVencimento(new Date(task.dueDate!));
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 normal-case tracking-normal ${className}`}
      title={`A anterior já foi concluída. Esta é a próxima vez desta tarefa recorrente, que vence ${vence}: não é a mesma. O selo some amanhã.`}
    >
      <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-500 px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wide text-white shadow-sm">
        <Repeat className="h-2.5 w-2.5" /> Próxima repetição
      </span>
      <span className="text-[10px] font-medium text-sky-600 dark:text-sky-400">vence {vence}</span>
    </span>
  );
}

/**
 * "De ontem" no cartão do Meu pack: o item que ficou para trás (08/12/2026).
 * Concluído com atraso, o de hoje entra logo em seguida, com o mesmo nome; o
 * selo diz qual é qual. Fica também na coluna Concluída, até a virada do dia.
 */
export function SeloDeOntem({ task, className = "" }: { task: Task; className?: string }) {
  const dia = packDeOutroDia(task);
  if (!dia) return null;
  const rotulo = rotuloDoDiaPassado(dia);
  const extenso = dia.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  });
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 normal-case tracking-normal ${className}`}
      title={
        task.status === "concluida"
          ? `Item do pack de ${extenso}, concluído com atraso.`
          : `Item do pack de ${extenso}, que ficou para trás. Ao concluir, o de hoje entra na lista em seguida.`
      }
    >
      <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-500 px-1.5 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wide text-white shadow-sm">
        <History className="h-2.5 w-2.5" /> De {rotulo}
      </span>
    </span>
  );
}
