import { feriadoNacional } from "./dias-uteis";
import type { Frequency, Task } from "./fluxo-types";

/**
 * Cálculo da próxima ocorrência de uma tarefa recorrente.
 *
 * Vive fora da store de propósito: é aritmética de calendário pura, o tipo de
 * coisa que quebra em casos de borda (dia 31 em fevereiro, horário de verão,
 * mês com cinco segundas) e que precisa poder ser conferida isoladamente.
 *
 * Histórico: a geração automática existia e foi removida no commit e708d06,
 * pelo bot do Lovable, sem justificativa — deixando a caixa "repete
 * automaticamente ao concluir" prometendo algo que não acontecia.
 */

/** Nomes dos dias, para os rótulos da interface. 0 = domingo. */
export const DIAS_SEMANA = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;

/** Marcador de "último dia do mês" em `recurringMonthDay`. */
export const ULTIMO_DIA_DO_MES = -1;

/** Marcador de "último dia útil do mês" em `recurringMonthDay`. */
export const ULTIMO_DIA_UTIL = -2;

/**
 * A repetição de um compromisso do pack: semanal, de segunda a sexta.
 * "Diária" incluiria sábado e domingo — o item de sábado ficaria pendente e
 * apareceria atrasado na segunda, descontando pontos de um dia sem expediente.
 * Decisão do usuário, 25/09/2026. Dá para mudar item a item na tarefa.
 */
export const RECORRENCIA_DO_PACK = {
  recurring: true,
  frequency: "semanal" as Frequency,
  recurringWeekdays: [1, 2, 3, 4, 5],
};

/**
 * Quando volta um compromisso do pack concluído, para o aviso da conclusão:
 * "amanhã" no meio da semana, o dia por extenso quando há fim de semana no
 * caminho — "concluí na sexta, cadê?" é a pergunta que ele responde.
 */
export function quandoVoltaNoPack(proxima: Date, agora: Date = new Date()): string {
  const amanha = new Date(agora);
  amanha.setDate(amanha.getDate() + 1);
  // A de ontem concluída hoje: a de hoje já está na lista.
  if (proxima.toDateString() === agora.toDateString()) {
    return "Compromisso do pack: o de hoje já está na sua lista.";
  }
  if (proxima.toDateString() === amanha.toDateString()) {
    return "Compromisso do pack: o próximo aparece amanhã.";
  }
  const dia = proxima.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  });
  return `Compromisso do pack: o próximo é para ${dia}.`;
}

export const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

/** Último dia do mês de uma data (28, 29, 30 ou 31). */
function ultimoDiaDoMes(ano: number, mes: number): number {
  return new Date(ano, mes + 1, 0).getDate();
}

// Feriados: ver `dias-uteis.ts` (a mesma regra vale para o atraso).

/** Último dia útil do mês: recua do último dia pulando fim de semana e feriado. */
function ultimoDiaUtil(ano: number, mes: number): number {
  const d = new Date(ano, mes, ultimoDiaDoMes(ano, mes));
  while (d.getDay() === 0 || d.getDay() === 6 || feriadoNacional(d)) d.setDate(d.getDate() - 1);
  return d.getDate();
}

/**
 * Move para o dia do mês pedido, sem escorregar para o mês seguinte.
 *
 * `new Date(2026, 1, 31)` vira 3 de março silenciosamente. Numa tarefa marcada
 * para o dia 31, isso faria a ocorrência de fevereiro aparecer em março e a de
 * março sumir. Aqui o dia é limitado ao tamanho real do mês.
 */
function comDiaDoMes(base: Date, dia: number): Date {
  const d = new Date(base);
  const ano = d.getFullYear();
  const mes = d.getMonth();
  const limite = ultimoDiaDoMes(ano, mes);
  d.setDate(
    dia === ULTIMO_DIA_UTIL
      ? ultimoDiaUtil(ano, mes)
      : dia === ULTIMO_DIA_DO_MES
        ? limite
        : Math.min(dia, limite),
  );
  return d;
}

/**
 * Até onde uma ocorrência pode ter saído do dia da regra e ainda ser dela.
 * Adiada: até 7 dias (o próximo dia útil fica a no máximo 4, e sobra para quem
 * escolhe o dia à mão). Antecipada: até 3 — a sexta antes de um sábado, domingo
 * ou segunda de feriado. Mais que isso seria adivinhar: um prazo dia 25 com a
 * regra "dia 1" é a de fevereiro adiantada ou a de janeiro atrasada?
 */
const FOLGA_ADIADA_MS = 7 * 86_400_000;
const FOLGA_ANTECIPADA_MS = 3 * 86_400_000;

/**
 * O dia da regra a que esta ocorrência corresponde — na mensal e na anual.
 *
 * Quase sempre é a própria `base`. Mas desde 15/12/2026 a ocorrência que cai
 * no fim de semana pode ser passada para o próximo dia útil (ou outro dia à
 * mão), e aí ela pode atravessar o mês: o "último dia do mês" de 31/01, um
 * domingo, vira segunda, 01/02. Contar o mês seguinte a partir de 01/02
 * pularia fevereiro; antecipar o dia 1º (domingo) para a sexta 30/01 faria a
 * próxima repetir fevereiro.
 *
 * Por isso a data da regra do mês vizinho, perto da `base` (ver as folgas),
 * ganha da do mês da `base`. A ocorrência que está no dia da regra fica com
 * ela mesma (distância zero), e a série sem nada movido conta como sempre
 * contou — conferido em 15/12/2026 contra a conta antiga, dia a dia de 2026 a
 * 2029, em todas as regras da mensal e da anual: nenhuma diferença.
 */
function dataDaRegra(base: Date, dia: number): Date {
  const noMes = (deslocamento: number) => {
    const d = new Date(base);
    d.setDate(1);
    d.setMonth(d.getMonth() + deslocamento);
    return comDiaDoMes(d, dia);
  };
  const distancia = (d: Date) => Math.abs(d.getTime() - base.getTime());
  let melhor = noMes(0);
  // -1: a regra do mês anterior, com a ocorrência adiada; +1: a do seguinte, antecipada.
  for (const [deslocamento, folga] of [
    [-1, FOLGA_ADIADA_MS],
    [1, FOLGA_ANTECIPADA_MS],
  ] as const) {
    const vizinha = noMes(deslocamento);
    if (distancia(vizinha) <= folga && distancia(vizinha) < distancia(melhor)) melhor = vizinha;
  }
  return melhor;
}

/**
 * O mês (0..11) da série anual. Sai do prazo, como sempre — mas do dia da
 * regra a que o prazo corresponde: a anual de 31/12 passada para 02/01 continua
 * sendo de dezembro. Ver `dataDaRegra`.
 */
export function mesDaSerieAnual(prazo: Date, recurringMonthDay?: number | null): number {
  return dataDaRegra(prazo, recurringMonthDay ?? prazo.getDate()).getMonth();
}

/**
 * A primeira data, a partir de hoje, que obedece à regra escolhida.
 *
 * Usada quando a pessoa escolhe o dia (ou o mês, no anual): o prazo da primeira
 * tarefa passa a seguir a regra também. Sem isso, escolher "último dia útil"
 * com o prazo em hoje criava a primeira para hoje e só as seguintes no dia certo.
 *
 * `mes` só vale para o anual. Devolve a data local à meia-noite.
 */
export function primeiraDataDaRegra(
  frequencia: "mensal" | "anual",
  dia: number,
  mes: number,
  hoje: Date = new Date(),
): Date {
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const tentativa = (ano: number, m: number) => comDiaDoMes(new Date(ano, m, 1), dia);
  if (frequencia === "mensal") {
    const nesteMes = tentativa(inicio.getFullYear(), inicio.getMonth());
    return nesteMes.getTime() >= inicio.getTime()
      ? nesteMes
      : tentativa(inicio.getFullYear(), inicio.getMonth() + 1);
  }
  const nesteAno = tentativa(inicio.getFullYear(), mes);
  return nesteAno.getTime() >= inicio.getTime()
    ? nesteAno
    : tentativa(inicio.getFullYear() + 1, mes);
}

/**
 * Próxima data de vencimento depois de `apartirDe`.
 *
 * Devolve `null` quando a recorrência já passou do limite (`recurringUntil`).
 * O horário do prazo original é preservado — tarefa criada para 23:59 continua
 * vencendo 23:59, e uma adiada para 9h mantém as 9h.
 */
export function proximaOcorrencia(
  tarefa: Pick<
    Task,
    | "dueDate"
    | "frequency"
    | "recurring"
    | "recurringUntil"
    | "recurringWeekdays"
    | "recurringMonthDay"
  >,
  apartirDe: Date = new Date(),
): Date | null {
  // Sem prazo não há de onde contar a próxima; a tela nem deixa combinar os dois.
  if (!tarefa.recurring || !tarefa.dueDate) return null;

  const prazo = new Date(tarefa.dueDate);
  if (Number.isNaN(prazo.getTime())) return null;

  /* A contagem parte do prazo, não de hoje: concluir adiantado não deve
     empurrar a série toda para frente. E concluir ATRASADO não pode pular o
     dia de hoje (28/10/2026): a série anda de ocorrência em ocorrência até a
     primeira que ainda não passou — hoje, se hoje é dia dela. Antes a conta
     partia de agora, e a diária de ontem concluída hoje gerava a de amanhã: o
     card de hoje nunca abria (Isabelly, no dia seguinte ao apagão do Azure). */
  const hoje = new Date(apartirDe.getFullYear(), apartirDe.getMonth(), apartirDe.getDate());
  let proxima = depoisDe(tarefa, prazo, prazo);
  if (!proxima) return null;
  for (let i = 0; i < 1000 && proxima.getTime() < hoje.getTime(); i++) {
    proxima = depoisDe(tarefa, proxima, prazo)!;
  }

  // O horário vem sempre do prazo original.
  proxima.setHours(prazo.getHours(), prazo.getMinutes(), prazo.getSeconds(), 0);

  if (tarefa.recurringUntil) {
    const limite = new Date(tarefa.recurringUntil);
    if (!Number.isNaN(limite.getTime()) && proxima.getTime() > limite.getTime()) return null;
  }

  return proxima;
}

/** A ocorrência seguinte a `base`, pela regra da tarefa. `prazo` é o original (dia do mês). */
function depoisDe(
  tarefa: Pick<Task, "frequency" | "recurringWeekdays" | "recurringMonthDay">,
  base: Date,
  prazo: Date,
): Date | null {
  let proxima: Date;

  switch (tarefa.frequency as Frequency) {
    case "diaria": {
      proxima = new Date(base);
      proxima.setDate(proxima.getDate() + 1);
      break;
    }

    case "semanal": {
      const escolhidos = (tarefa.recurringWeekdays ?? []).filter((d) => d >= 0 && d <= 6);
      if (escolhidos.length === 0) {
        proxima = new Date(base);
        proxima.setDate(proxima.getDate() + 7);
        break;
      }
      // Varre os próximos sete dias e para no primeiro marcado. Cobre "segunda
      // e quinta" sem precisar ordenar nem tratar a virada da semana.
      const ordenados = [...new Set(escolhidos)].sort((a, b) => a - b);
      proxima = new Date(base);
      /* Feriado nacional não conta (relato de 13/10/2026: o pack de "dias
         úteis" nasceu no 12/10 e foi cobrado como atrasado no dia seguinte).
         A busca vai até três semanas: "só segunda" com uma segunda-feira de
         feriado pula para a segunda seguinte. */
      for (let i = 1; i <= 21; i++) {
        const tentativa = new Date(base);
        tentativa.setDate(tentativa.getDate() + i);
        if (ordenados.includes(tentativa.getDay()) && !feriadoNacional(tentativa)) {
          proxima = tentativa;
          break;
        }
      }
      break;
    }

    case "alternado": {
      // Dia sim, dia não: a cada 2 dias corridos, contados do prazo.
      proxima = new Date(base);
      proxima.setDate(proxima.getDate() + 2);
      break;
    }

    case "quinzenal": {
      // A cada 15 dias corridos, contados do prazo — e não duas vezes por mês.
      proxima = new Date(base);
      proxima.setDate(proxima.getDate() + 15);
      break;
    }

    case "mensal": {
      const dia = tarefa.recurringMonthDay ?? prazo.getDate();
      // Do dia da regra, não do prazo movido para fora do fim de semana.
      proxima = dataDaRegra(base, dia);
      // Dia 1 antes de trocar de mês: senão, partindo do dia 31, o setMonth
      // pularia um mês inteiro pelo mesmo motivo do comDiaDoMes.
      proxima.setDate(1);
      proxima.setMonth(proxima.getMonth() + 1);
      proxima = comDiaDoMes(proxima, dia);
      break;
    }

    case "anual": {
      /* O mês vem do prazo: a tarefa anual guarda só o dia (`recurringMonthDay`),
         e quem escolhe o mês na tela está movendo o prazo para ele. Assim a série
         não precisa de coluna nova e continua ancorada no prazo, como a mensal.
         Concluir com meses de atraso a de dezembro passado gera a deste
         dezembro, não a do ano que vem (o laço de `proximaOcorrencia`).
         Mês e ano saem do dia da regra (`dataDaRegra`): a de 31/12 passada
         para 02/01 continua sendo a de dezembro daquele ano. */
      const dia = tarefa.recurringMonthDay ?? prazo.getDate();
      const ano = dataDaRegra(base, dia).getFullYear();
      proxima = comDiaDoMes(new Date(ano + 1, mesDaSerieAnual(prazo, dia), 1), dia);
      proxima.setHours(prazo.getHours(), prazo.getMinutes(), prazo.getSeconds(), 0);
      break;
    }

    default:
      return null;
  }

  return proxima;
}

/**
 * Quanto somar a um instante para que o calendário LOCAL desta máquina leia a
 * hora de Brasília. Zero num navegador no Brasil; −3h num servidor em UTC.
 *
 * O Brasil não tem horário de verão desde 2019: o fuso é sempre −03:00.
 */
function deslocamentoParaBrasilia(agora: Date): number {
  return (agora.getTimezoneOffset() - 180) * 60_000;
}

/**
 * `proximaOcorrencia` no calendário de Brasília, em qualquer máquina.
 *
 * A conta usa o calendário local (getDay, setDate, setHours). No navegador ele
 * é o de Brasília; no servidor, que roda em UTC, um prazo às 23:59 de Brasília
 * já é 02:59 do dia seguinte, e a "segunda-feira" da recorrência viraria terça.
 * Aqui as datas entram deslocadas para o relógio local ler a hora de Brasília,
 * e a resposta volta sem o deslocamento.
 */
export function proximaOcorrenciaEmBrasilia(
  tarefa: Parameters<typeof proximaOcorrencia>[0],
  agora: Date = new Date(),
): Date | null {
  const d = deslocamentoParaBrasilia(agora);
  const mover = (iso: string | null | undefined) =>
    iso ? new Date(new Date(iso).getTime() + d).toISOString() : iso;
  const proxima = proximaOcorrencia(
    {
      ...tarefa,
      dueDate: mover(tarefa.dueDate) ?? null,
      recurringUntil: mover(tarefa.recurringUntil),
    },
    new Date(agora.getTime() + d),
  );
  return proxima ? new Date(proxima.getTime() - d) : null;
}

/** A meia-noite (em Brasília) que abre o dia de `d`. */
export function inicioDoDiaEmBrasilia(d: Date): Date {
  const desloc = deslocamentoParaBrasilia(d);
  const local = new Date(d.getTime() + desloc);
  local.setHours(0, 0, 0, 0);
  return new Date(local.getTime() - desloc);
}

/** A próxima meia-noite de Brasília — quando nasce a próxima ocorrência. */
export function meiaNoiteDeAmanhaEmBrasilia(agora: Date = new Date()): Date {
  const d = deslocamentoParaBrasilia(agora);
  const local = new Date(agora.getTime() + d);
  local.setHours(24, 0, 0, 0);
  return new Date(local.getTime() - d);
}

/** Descrição curta da regra, para mostrar na interface. */
export function descreverRecorrencia(
  tarefa: Pick<Task, "frequency" | "recurring" | "recurringWeekdays" | "recurringMonthDay"> & {
    /** Só o anual usa: o mês sai do prazo. "yyyy-MM-dd" ou ISO. */
    dueDate?: string;
  },
): string {
  if (!tarefa.recurring) return "Não repete";
  switch (tarefa.frequency as Frequency) {
    case "diaria":
      return "Todo dia, inclusive sábado e domingo";
    case "alternado":
      return "Dia sim, dia não";
    case "semanal": {
      const dias = (tarefa.recurringWeekdays ?? []).filter((d) => d >= 0 && d <= 6);
      if (dias.length === 0) return "Toda semana";
      if (dias.length === 7) return "Todo dia";
      const unicos = [...new Set(dias)].sort((a, b) => a - b);
      if (unicos.join() === "1,2,3,4,5") return "Dias úteis (seg a sex)";
      const nomes = [...new Set(dias)].sort((a, b) => a - b).map((d) => DIAS_SEMANA[d]);
      return `Toda ${nomes.join(", ")}`;
    }
    case "quinzenal":
      return "A cada 15 dias";
    case "mensal": {
      const dia = tarefa.recurringMonthDay;
      if (dia === ULTIMO_DIA_UTIL) return "Todo último dia útil do mês";
      if (dia === ULTIMO_DIA_DO_MES) return "Todo último dia do mês";
      if (dia && dia >= 1 && dia <= 31) return `Todo dia ${dia} de cada mês`;
      return "Todo mês";
    }
    case "anual": {
      // "yyyy-MM-dd" é lido no fuso local; um ISO completo passa pelo Date —
      // 23:59 do dia 31 no Brasil já é dia 1º em UTC, e o mês viraria.
      const raw = tarefa.dueDate ?? "";
      const so = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
      const prazo = so ? new Date(Number(so[1]), Number(so[2]) - 1, Number(so[3])) : new Date(raw);
      if (!raw || Number.isNaN(prazo.getTime())) return "Todo ano";
      const dia = tarefa.recurringMonthDay;
      const mes = MESES[mesDaSerieAnual(prazo, dia)];
      if (dia === ULTIMO_DIA_UTIL) return `Todo ano, no último dia útil de ${mes}`;
      if (dia === ULTIMO_DIA_DO_MES) return `Todo ano, no último dia de ${mes}`;
      const n = dia && dia >= 1 && dia <= 31 ? dia : prazo.getDate();
      return `Todo ano, em ${n} de ${mes}`;
    }
    default:
      return "Não repete";
  }
}
