import { dataParaIso, isoParaData } from "./data-iso";
import { ehFeriadoNacional } from "./dias-uteis";
import type { ActivityEntry, Frequency } from "./fluxo-types";

/**
 * Prazo num dia sem expediente: sábado, domingo ou feriado nacional.
 *
 * Pedido de 15/12/2026: ao criar ou abrir uma tarefa com o prazo no fim de
 * semana, avisar com uma bandeira e oferecer três saídas — passar para o
 * próximo dia útil, escolher outro dia ou manter. A recorrente que cai num dia
 * desses recebe as mesmas opções.
 *
 * O feriado entra junto porque "dia útil" no sistema já é isso (`dias-uteis.ts`):
 * o próximo dia útil de um sábado antes de um feriado é a terça, e um prazo no
 * Natal tem o mesmo problema de um prazo no domingo.
 *
 * Para o atraso nada muda: o prazo num dia sem expediente já vence no fim do
 * próximo dia útil (`fimDoPrazoEfetivo`). A bandeira é sobre o que a pessoa
 * planejou, não sobre pontos.
 *
 * Sem `Date` de instante nas contas: tudo anda como "yyyy-MM-dd" lido no
 * calendário local, o que vale igual no navegador (Brasília) e no servidor
 * (UTC), desde que o dia chegue já convertido para Brasília.
 */

export type DiaSemExpediente = {
  motivo: "sabado" | "domingo" | "feriado";
  /** "sábado", "domingo" ou "feriado" — para "o prazo cai num sábado". */
  nome: string;
  /** "Sáb.", "Dom." ou "Feriado" — a bandeira do cartão. */
  curto: string;
};

/** O dia ("yyyy-MM-dd") é sábado, domingo ou feriado nacional? */
export function diaSemExpediente(dia: string | null | undefined): DiaSemExpediente | null {
  const d = isoParaData(dia);
  if (!d) return null;
  const semana = d.getDay();
  if (semana === 6) return { motivo: "sabado", nome: "sábado", curto: "Sáb." };
  if (semana === 0) return { motivo: "domingo", nome: "domingo", curto: "Dom." };
  if (ehFeriadoNacional(d.getFullYear(), d.getMonth(), d.getDate())) {
    return { motivo: "feriado", nome: "feriado", curto: "Feriado" };
  }
  return null;
}

/** O primeiro dia útil DEPOIS de `dia`: a segunda de um sábado; a terça, se a segunda é feriado. */
export function proximoDiaUtil(dia: string): string {
  const d = isoParaData(dia) ?? new Date();
  for (let i = 0; i < 15; i++) {
    d.setDate(d.getDate() + 1);
    if (!diaSemExpediente(dataParaIso(d))) break;
  }
  return dataParaIso(d);
}

/** "seg., 21/12" — o dia nos botões e nos textos do aviso. */
export function rotuloDoDia(dia: string): string {
  const d = isoParaData(dia);
  if (!d) return dia;
  return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
}

/** "20/12/2026" — como o histórico escreve o dia. */
function diaPorExtenso(dia: string): string {
  const [a, m, d] = dia.split("-");
  return `${d}/${m}/${a}`;
}

type RegraDaSerie = {
  recurring: boolean;
  frequency: Frequency;
  recurringWeekdays?: number[] | null;
  recurringMonthDay?: number | null;
};

/**
 * A regra da recorrente põe a tarefa neste dia de propósito, e aí não há o que
 * avisar: a diária repete todo dia, sábado e domingo inclusive (é o que o nome
 * diz na tela), e a semanal repete nos dias marcados — ou, sem nenhum, no dia
 * da semana do prazo. Quem marcou o sábado quer o sábado.
 *
 * O feriado numa semanal não conta como escolha: a série pula feriado sozinha
 * (`proximaOcorrencia`), então ele só aparece no primeiro prazo, posto à mão.
 */
export function regraEscolheuODia(
  t: RegraDaSerie,
  dia: string,
  sem: DiaSemExpediente | null = diaSemExpediente(dia),
): boolean {
  if (!t.recurring || !sem) return false;
  if (t.frequency === "diaria") return true;
  if (t.frequency === "semanal") {
    if (sem.motivo === "feriado") return false;
    const d = isoParaData(dia);
    const marcados = (t.recurringWeekdays ?? []).filter((n) => n >= 0 && n <= 6);
    return !!d && (marcados.length === 0 || marcados.includes(d.getDay()));
  }
  return false;
}

/** O dia ("yyyy-MM-dd") do prazo, no calendário de quem vê — Brasília. */
export function diaDoPrazo(dueDate: string | null | undefined): string | null {
  if (!dueDate) return null;
  const d = new Date(dueDate);
  return Number.isNaN(d.getTime()) ? null : dataParaIso(d);
}

/**
 * O aviso vale para este dia? Um dia sem expediente que a regra da série não
 * escolheu, de hoje em diante. O prazo que já passou fica de fora: a tarefa já
 * mostra o atraso, e "passar para a segunda" de uma semana que acabou não
 * resolve nada.
 *
 * `hoje` em "yyyy-MM-dd"; compara texto, que no formato ISO ordena igual à data.
 */
export function avisoDoDia(
  t: RegraDaSerie,
  dia: string | null | undefined,
  hoje: string = dataParaIso(new Date()),
): DiaSemExpediente | null {
  if (!dia || dia < hoje) return null;
  const sem = diaSemExpediente(dia);
  return sem && !regraEscolheuODia(t, dia, sem) ? sem : null;
}

/**
 * A bandeira do cartão: tarefa aberta, prazo de hoje em diante num dia sem
 * expediente (ver `avisoDoDia`). Fica enquanto o prazo estiver lá, mesmo depois
 * de alguém escolher "manter": ela informa quem recebe a tarefa, e quem recebe
 * pode não ter visto.
 */
export function bandeiraDoPrazo(
  t: RegraDaSerie & { status: string; dueDate: string | null },
  hoje?: string,
): DiaSemExpediente | null {
  if (t.status === "concluida") return null;
  return avisoDoDia(t, diaDoPrazo(t.dueDate), hoje);
}

/* ── "Manter como está" ──────────────────────────────────────────────────
 * Fica no histórico da tarefa, sem coluna nova: "manteve o prazo no sábado,
 * 20/12/2026". É o servidor que escreve (ver `manterPrazoSemExpediente`); a
 * janela da tarefa lê a linha para não perguntar de novo pelo mesmo dia. Mudar
 * o prazo para outro dia sem expediente pergunta outra vez — a linha diz o dia.
 */

const MANTEVE = "manteve o prazo ";

/** O texto da linha do histórico. */
export function textoDoPrazoMantido(dia: string, sem: DiaSemExpediente): string {
  return `${MANTEVE}no ${sem.nome}, ${diaPorExtenso(dia)}`;
}

/** A linha do histórico que manteve ESTE dia, se houver (a mais recente). */
export function quemManteve(
  activity: ActivityEntry[] | undefined,
  dia: string,
): ActivityEntry | undefined {
  const marca = diaPorExtenso(dia);
  let achada: ActivityEntry | undefined;
  for (const a of activity ?? []) {
    if (!a.text.startsWith(MANTEVE) || !a.text.endsWith(marca)) continue;
    if (!achada || a.at > achada.at) achada = a;
  }
  return achada;
}

/* ── Mover uma ocorrência da série ───────────────────────────────────────── */

/**
 * O `recurringMonthDay` a gravar quando UMA ocorrência sai do fim de semana.
 *
 * A mensal e a anual sem dia escolhido repetem "no dia do prazo": passar o dia
 * 15 (sábado) para o 17 faria a série inteira ir para o dia 17. Antes de mover,
 * o dia de sempre vira regra explícita, e a próxima volta para o 15.
 *
 * `undefined` = nada a mudar na regra.
 */
export function diaDaSerieAoMover(t: RegraDaSerie, diaOriginal: string): number | undefined {
  if (!t.recurring || (t.frequency !== "mensal" && t.frequency !== "anual")) return undefined;
  if (t.recurringMonthDay !== null && t.recurringMonthDay !== undefined) return undefined;
  return isoParaData(diaOriginal)?.getDate();
}

/** O que mover esta ocorrência faz com as próximas, dito no aviso. */
export function efeitoNaSerie(t: RegraDaSerie): string | null {
  if (!t.recurring) return null;
  switch (t.frequency) {
    case "mensal":
    case "anual":
      return "Muda só esta ocorrência: a próxima continua no dia de sempre.";
    case "semanal":
      return "Muda só esta ocorrência: a série continua nos dias marcados.";
    case "quinzenal":
    case "alternado":
      return "A série passa a contar a partir da nova data.";
    default:
      return null;
  }
}
