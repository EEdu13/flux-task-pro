import { useState } from "react";
import { Flag } from "lucide-react";
import { toast } from "sonner";

import { CampoData } from "@/components/campo-data";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { esperarGravacaoDaTarefa } from "@/lib/fluxo-store";
import type { Task } from "@/lib/fluxo-types";
import { avisarHistoricoMudou } from "@/lib/historico-eventos";
import {
  bandeiraDoPrazo,
  diaDoPrazo,
  efeitoNaSerie,
  proximoDiaUtil,
  rotuloDoDia,
  type DiaSemExpediente,
} from "@/lib/prazo-sem-expediente";
import { cn } from "@/lib/utils";

/**
 * Prazo no fim de semana (ou feriado): a bandeira do cartão e o quadro com as
 * três saídas — próximo dia útil, outro dia, manter. Pedido de 15/12/2026; a
 * regra mora em `prazo-sem-expediente.ts`.
 *
 * Violeta de propósito: vermelho é atraso, âmbar é o pack e o "flag do gestor".
 * A bandeira do cartão e o quadro da janela têm a mesma cor, para quem viu uma
 * reconhecer a outra.
 */

const COR_TEXTO = "text-violet-700 dark:text-violet-300";
const COR_ICONE = "text-violet-600 dark:text-violet-400";
const COR_CAIXA = "border-violet-500/40 bg-violet-500/10";
const COR_BOTAO =
  "border-violet-500/40 bg-card text-violet-700 hover:border-violet-500 hover:bg-violet-500/15 dark:text-violet-300";

/** "num sábado (19/12)" */
function ondeCai(dia: string, sem: DiaSemExpediente): string {
  const [, m, d] = dia.split("-");
  return `num ${sem.nome} (${d}/${m})`;
}

/** A bandeira do cartão. Some sozinha quando o prazo não está num dia sem expediente. */
export function BandeiraSemExpediente({
  task,
  className,
}: {
  task: Pick<Task, "status" | "dueDate" | "recurring" | "frequency" | "recurringWeekdays">;
  className?: string;
}) {
  const sem = bandeiraDoPrazo(task);
  const dia = diaDoPrazo(task.dueDate);
  if (!sem || !dia) return null;
  return (
    <span
      title={`O prazo cai ${ondeCai(dia, sem)}. Só conta como atrasada depois de ${rotuloDoDia(proximoDiaUtil(dia))}. Abra a tarefa para passar para um dia útil ou manter.`}
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
        "bg-violet-500/15",
        COR_TEXTO,
        className,
      )}
    >
      <Flag className="h-2.5 w-2.5 fill-current" />
      {sem.curto}
    </span>
  );
}

/**
 * O quadro da janela da tarefa (e do "Clonar"), logo abaixo do prazo.
 *
 * Mover só troca o campo — grava com o Salvar, como o resto da janela. Manter
 * é decisão: quem chama a registra no histórico (`registrarPrazoMantido`).
 */
export function AvisoDePrazoSemExpediente({
  dia,
  sem,
  regra,
  mantidoPor,
  aoMover,
  aoManter,
  compacto = false,
  className,
}: {
  /** O prazo em "yyyy-MM-dd". */
  dia: string;
  sem: DiaSemExpediente;
  /** A regra da recorrente, para dizer o que acontece com as próximas. */
  regra?: Parameters<typeof efeitoNaSerie>[0];
  /** Já mantido: o nome de quem decidiu (vazio = nesta janela, ainda não gravado). */
  mantidoPor?: string | null;
  aoMover: (novoDia: string) => void;
  aoManter: () => void;
  /** Dentro do balão da grade: sem a moldura, que o balão já tem. */
  compacto?: boolean;
  className?: string;
}) {
  const [reaberto, setReaberto] = useState(false);
  const util = proximoDiaUtil(dia);
  const efeito = regra ? efeitoNaSerie(regra) : null;

  if (mantidoPor !== undefined && mantidoPor !== null && !reaberto) {
    return (
      <div
        className={cn(
          "flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-[11px]",
          COR_CAIXA,
          className,
        )}
      >
        <Flag className={cn("h-3 w-3 shrink-0 fill-current", COR_ICONE)} />
        <span className={COR_TEXTO}>
          Prazo mantido {ondeCai(dia, sem)}
          {mantidoPor ? ` por ${mantidoPor}` : ""}.
        </span>
        <button
          type="button"
          onClick={() => setReaberto(true)}
          className="ml-auto shrink-0 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          rever
        </button>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label="Prazo num dia sem expediente"
      className={cn(compacto ? "" : cn("rounded-md border p-2.5", COR_CAIXA), "text-xs", className)}
    >
      <div className="flex items-start gap-2">
        <Flag className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 fill-current", COR_ICONE)} />
        <div className="min-w-0 flex-1">
          <p className={cn("font-semibold", COR_TEXTO)}>O prazo cai {ondeCai(dia, sem)}.</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Sem mudar nada, a tarefa só conta como atrasada depois de {rotuloDoDia(util)}.
            {efeito ? ` ${efeito}` : ""}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setReaberto(false);
                aoMover(util);
              }}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[11px] font-semibold transition",
                "border-violet-600 bg-violet-600 text-white hover:bg-violet-700",
              )}
            >
              Passar para {rotuloDoDia(util)}
            </button>
            <CampoData
              value=""
              onChange={(v) => {
                if (!v) return;
                setReaberto(false);
                aoMover(v);
              }}
              limpavel={false}
              placeholder="Escolher outro dia"
              title="Escolher outro dia para o prazo"
              className={cn("h-[26px] rounded-full px-2.5 text-[11px] font-medium", COR_BOTAO)}
            />
            <button
              type="button"
              onClick={() => {
                setReaberto(false);
                aoManter();
              }}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[11px] font-medium transition",
                COR_BOTAO,
              )}
            >
              Manter como está
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A bandeira da grade de criação, com o mesmo quadro num balão: a linha da
 * grade não tem lugar para ele aberto.
 */
export function BandeiraComOpcoes({
  dia,
  sem,
  regra,
  aoMover,
  aoManter,
}: {
  dia: string;
  sem: DiaSemExpediente;
  regra?: Parameters<typeof efeitoNaSerie>[0];
  aoMover: (novoDia: string) => void;
  aoManter: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={`O prazo cai ${ondeCai(dia, sem)} — clique para escolher`}
          aria-label={`O prazo cai ${ondeCai(dia, sem)}. Escolher o que fazer`}
          className={cn(
            "inline-flex h-6 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[10px] font-semibold transition",
            "bg-violet-500/15 hover:bg-violet-500/25",
            COR_TEXTO,
          )}
        >
          <Flag className="h-2.5 w-2.5 fill-current" />
          {sem.curto}
        </button>
      </PopoverTrigger>
      {/* z-450: acima dos modais (até z-400), como o calendário do prazo. */}
      <PopoverContent align="start" className="z-450 w-80 border-violet-500/40 p-3">
        <AvisoDePrazoSemExpediente
          dia={dia}
          sem={sem}
          regra={regra}
          compacto
          aoMover={(v) => {
            setAberto(false);
            aoMover(v);
          }}
          aoManter={() => {
            setAberto(false);
            aoManter();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Grava no histórico que o prazo fica no dia sem expediente — o "Manter como
 * está". Espera a gravação da tarefa que estiver na fila: na criação, a tarefa
 * ainda não existe no banco; depois de trocar o dia, o banco ainda tem o antigo.
 */
export async function registrarPrazoMantido(taskId: string): Promise<void> {
  try {
    await esperarGravacaoDaTarefa(taskId);
    const { manterPrazoSemExpediente } = await import("@/lib/tarefas.functions");
    await manterPrazoSemExpediente({ data: { id: taskId } });
    avisarHistoricoMudou(taskId);
  } catch (e) {
    toast.error("Não deu para registrar que o prazo fica como está.", {
      description: (e as Error)?.message,
    });
  }
}
