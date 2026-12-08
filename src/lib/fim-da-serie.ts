import { dataParaIso } from "./data-iso";
import { fimDoPrazoEfetivo } from "./dias-uteis";
import type { Frequency, Task } from "./fluxo-types";
import {
  inicioDoDiaEmBrasilia,
  meiaNoiteDeAmanhaEmBrasilia,
  proximaOcorrencia,
} from "./recorrencia";

/*
 * "Fim da série" (08/12/2026): o aviso de quando uma recorrente para de repetir.
 *
 * Uma série acaba calada de dois jeitos:
 * 1. Concluir e tirar a repetição na mesma gravação, na janela da tarefa. Em
 *    08/12 duas renovações de certificado anuais foram concluídas assim, e a
 *    próxima nunca nasceu.
 * 2. Concluir a última antes do "repetir até". Em 25/11, 32 séries de pack de
 *    9 pessoas pararam desse jeito, sem ninguém perceber.
 *
 * Nos dois casos a pessoa escolhe: continuar sem data para acabar, continuar
 * até uma data ou encerrar. Aqui fica só a conta; a janela é `fim-da-serie.tsx`.
 */

type Serie = Pick<
  Task,
  | "dueDate"
  | "frequency"
  | "recurring"
  | "recurringUntil"
  | "recurringWeekdays"
  | "recurringMonthDay"
>;

/** O evento que abre o aviso. A janela mora na raiz (`PortaDoFimDaSerie`). */
export const EVENTO_FIM_DA_SERIE = "fluxo:fim-da-serie";

/**
 * Abre o aviso "Fim da série" para uma tarefa recém-concluída.
 *
 * Fica aqui, e não no componente, porque quem chama é a store, e a store não
 * pode importar a janela: a janela importa a store.
 */
export function avisarFimDaSerie(tarefa: Task): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<Task>(EVENTO_FIM_DA_SERIE, { detail: tarefa }));
}

/** O "repetir até" de um dia "yyyy-MM-dd": o fim desse dia, como a janela da tarefa grava. */
export function fimDoDia(dia: string): string {
  return new Date(`${dia}T23:59:59`).toISOString();
}

/** Esta ocorrência é a última da série por causa do "repetir até"? */
export function ehUltimaPeloLimite(t: Serie, agora: Date = new Date()): boolean {
  return !!t.recurring && !!t.dueDate && !!t.recurringUntil && proximaOcorrencia(t, agora) === null;
}

/**
 * Já existe ocorrência da mesma série DEPOIS desta (mesmo título e responsável,
 * prazo mais adiante)? Então concluir esta, atrasada, não encerra nada: a
 * série seguiu. É a mesma conferência que o servidor faz em `estenderSerie`.
 */
export function temOcorrenciaDepois(
  t: Pick<Task, "id" | "title" | "assigneeId" | "dueDate">,
  tarefas: readonly Pick<Task, "id" | "title" | "assigneeId" | "dueDate" | "recurring">[],
): boolean {
  if (!t.dueDate) return false;
  const prazo = new Date(t.dueDate).getTime();
  return tarefas.some(
    (x) =>
      x.id !== t.id &&
      x.recurring &&
      x.title === t.title &&
      x.assigneeId === t.assigneeId &&
      !!x.dueDate &&
      new Date(x.dueDate).getTime() > prazo,
  );
}

/** A próxima ocorrência se a série continuar: sem limite (`ate` nulo) ou até o fim do dia `ate`. */
export function proximaSeContinuar(
  t: Serie,
  ate: string | null,
  agora: Date = new Date(),
): Date | null {
  return proximaOcorrencia(
    { ...t, recurring: true, recurringUntil: ate ? fimDoDia(ate) : null },
    agora,
  );
}

/**
 * Quando a próxima entra na lista: a mesma conta do servidor (`nasceEm`, em
 * `criarProximaOcorrencia`). Fora do pack, na hora. No pack: amanhã à
 * meia-noite; já, se ela é para hoje; e nunca antes de acabar o dia do prazo
 * da atual (concluir adiantado não traz a seguinte mais cedo).
 */
export function quandoAparece(
  proxima: Date,
  prazoAtual: string,
  noPack: boolean,
  agora: Date = new Date(),
): Date {
  if (!noPack) return agora;
  return new Date(
    Math.max(
      Math.min(
        meiaNoiteDeAmanhaEmBrasilia(agora).getTime(),
        inicioDoDiaEmBrasilia(proxima).getTime(),
      ),
      fimDoPrazoEfetivo(prazoAtual) + 1,
    ),
  );
}

/** "qui., 04/12/2027": o dia da próxima, com o da semana. */
export function dataLonga(d: Date): string {
  return d.toLocaleDateString("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/** Quando ela aparece, do jeito que se fala: "agora mesmo", "amanhã (09/12)", "em 16/12/2026". */
export function rotuloDeQuandoAparece(d: Date, agora: Date = new Date()): string {
  if (d.getTime() <= agora.getTime()) return "agora mesmo";
  const amanha = new Date(agora);
  amanha.setDate(amanha.getDate() + 1);
  const ddmm = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  if (d.toDateString() === agora.toDateString()) return "ainda hoje";
  if (d.toDateString() === amanha.toDateString()) return `amanhã (${ddmm})`;
  return `em ${d.toLocaleDateString("pt-BR")}`;
}

/* Atalhos do "continuar até", na escala da frequência: "+1 mês" não serve
   para uma anual, e "+5 anos" não serve para uma diária. */
const ATALHOS: Record<Frequency, { rotulo: string; meses: number }[]> = {
  diaria: [
    { rotulo: "+1 mês", meses: 1 },
    { rotulo: "+3 meses", meses: 3 },
    { rotulo: "+6 meses", meses: 6 },
    { rotulo: "+1 ano", meses: 12 },
  ],
  alternado: [
    { rotulo: "+1 mês", meses: 1 },
    { rotulo: "+3 meses", meses: 3 },
    { rotulo: "+6 meses", meses: 6 },
    { rotulo: "+1 ano", meses: 12 },
  ],
  semanal: [
    { rotulo: "+1 mês", meses: 1 },
    { rotulo: "+3 meses", meses: 3 },
    { rotulo: "+6 meses", meses: 6 },
    { rotulo: "+1 ano", meses: 12 },
  ],
  quinzenal: [
    { rotulo: "+3 meses", meses: 3 },
    { rotulo: "+6 meses", meses: 6 },
    { rotulo: "+1 ano", meses: 12 },
  ],
  mensal: [
    { rotulo: "+6 meses", meses: 6 },
    { rotulo: "+1 ano", meses: 12 },
    { rotulo: "+2 anos", meses: 24 },
  ],
  anual: [
    { rotulo: "+2 anos", meses: 24 },
    { rotulo: "+5 anos", meses: 60 },
  ],
};

/** `base` + `meses`, sem escorregar de mês: 31/01 + 1 mês é 28/02, não 03/03. */
function somarMeses(base: Date, meses: number): Date {
  const alvo = new Date(base.getFullYear(), base.getMonth() + meses, 1);
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  alvo.setDate(Math.min(base.getDate(), ultimo));
  return alvo;
}

/**
 * Os atalhos do "continuar até", contados do prazo da atual (ou de hoje, se o
 * prazo já passou). Só os que deixam a série com pelo menos mais uma.
 */
export function atalhosDoLimite(
  t: Serie,
  agora: Date = new Date(),
): { rotulo: string; dia: string }[] {
  const prazo = t.dueDate ? new Date(t.dueDate) : agora;
  const base = prazo.getTime() > agora.getTime() ? prazo : agora;
  return (ATALHOS[t.frequency] ?? ATALHOS.diaria)
    .map((a) => ({ rotulo: a.rotulo, dia: dataParaIso(somarMeses(base, a.meses)) }))
    .filter((a) => proximaSeContinuar(t, a.dia, agora) !== null);
}

/**
 * O "repetir até" que a janela já traz preenchido: o que a série tinha, se
 * com ele ainda há próxima. Senão, vazio.
 */
export function limiteInicial(t: Serie, agora: Date = new Date()): string {
  if (!t.recurringUntil) return "";
  const instante = new Date(t.recurringUntil);
  if (Number.isNaN(instante.getTime())) return "";
  const dia = dataParaIso(instante);
  return proximaSeContinuar(t, dia, agora) ? dia : "";
}
