import type { Task } from "./fluxo-types";

/*
 * Os selos que dizem de que dia é uma ocorrência de tarefa recorrente
 * (pedido do usuário, 08/12/2026). A mesma tarefa aparece mais de uma vez com o
 * mesmo título, e sem dizer qual é qual a pessoa se confunde:
 *
 * - "De ontem", no Meu pack: o item que ficou para trás. Concluído com
 *   atraso, o de hoje entra logo em seguida, com o mesmo nome.
 * - "Próxima repetição", fora do pack: a que nasceu agora, quando a anterior
 *   foi concluída. Não é a mesma; vale só no dia em que nasceu.
 *
 * Os componentes ficam em `selo-nova.tsx`.
 */

function mesmoDia(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function inicioDoDia(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * O dia do item do pack, se é de um dia ANTERIOR a hoje: o que ficou para
 * trás. Sem prazo, ou de hoje em diante, `null`.
 */
export function packDeOutroDia(
  t: Pick<Task, "inPack" | "dueDate">,
  agora: Date = new Date(),
): Date | null {
  if (!t.inPack || !t.dueDate) return null;
  const prazo = new Date(t.dueDate);
  if (Number.isNaN(prazo.getTime())) return null;
  return inicioDoDia(prazo) < inicioDoDia(agora) ? prazo : null;
}

/** "ontem", ou o dia com a semana ("sáb., 06/12") quando é mais antigo. */
export function rotuloDoDiaPassado(d: Date, agora: Date = new Date()): string {
  const ontem = new Date(agora);
  ontem.setDate(ontem.getDate() - 1);
  if (mesmoDia(d, ontem)) return "ontem";
  return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
}

/** "hoje", "amanhã", ou o dia com a semana ("sex., 12/12"). */
export function rotuloDoVencimento(d: Date, agora: Date = new Date()): string {
  if (mesmoDia(d, agora)) return "hoje";
  const amanha = new Date(agora);
  amanha.setDate(amanha.getDate() + 1);
  if (mesmoDia(d, amanha)) return "amanhã";
  return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
}

/**
 * É a próxima repetição que nasceu HOJE, quando a anterior foi concluída? Fora
 * do pack, aberta, criada hoje, e com uma ocorrência concluída da mesma série
 * (mesmo título e responsável, prazo antes do dela) na lista. A série é
 * reconhecida pelo título, como no resto do sistema: renomeada, o selo não
 * aparece.
 *
 * O pack fica de fora: lá a próxima nasce à meia-noite e é simplesmente o item
 * do dia.
 */
export function ehProximaRepeticao(
  t: Pick<
    Task,
    "id" | "recurring" | "inPack" | "status" | "createdAt" | "dueDate" | "title" | "assigneeId"
  >,
  tarefas: readonly Pick<Task, "id" | "status" | "title" | "assigneeId" | "dueDate">[],
  agora: Date = new Date(),
): boolean {
  if (!t.recurring || t.inPack || t.status === "concluida" || !t.createdAt || !t.dueDate) {
    return false;
  }
  const criada = new Date(t.createdAt);
  if (Number.isNaN(criada.getTime()) || !mesmoDia(criada, agora)) return false;
  const prazo = new Date(t.dueDate).getTime();
  return tarefas.some(
    (x) =>
      x.id !== t.id &&
      x.status === "concluida" &&
      x.title === t.title &&
      x.assigneeId === t.assigneeId &&
      !!x.dueDate &&
      new Date(x.dueDate).getTime() < prazo,
  );
}
