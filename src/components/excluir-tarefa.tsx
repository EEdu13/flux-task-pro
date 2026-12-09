import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarX2, Repeat, Trash2 } from "lucide-react";
import { useEscFecha } from "@/hooks/use-esc-fecha";
import { TravaScroll } from "@/components/trava-scroll";
import { confirmar, type OpcoesConfirmacao } from "@/components/confirm-dialog";
import { useFluxo } from "@/lib/fluxo-store";
import { dataLonga, temOcorrenciaDepois } from "@/lib/fim-da-serie";
import { descreverRecorrencia, proximaOcorrencia } from "@/lib/recorrencia";
import type { Task } from "@/lib/fluxo-types";

/*
 * Excluir uma tarefa que se repete (09/12/2026): a janela pergunta se sai só
 * esta ocorrência ou a série toda. A resposta vai para `deleteTask` como
 * `serie`, e o servidor faz o resto (`arquivarTarefa`).
 *
 * - Só esta: a série continua. Sem isso, excluir a de hoje encerrava a série
 *   calada, porque a próxima só nasce quando a atual é concluída.
 * - A série toda: saem esta e as próximas ainda abertas. As concluídas ficam,
 *   porque são o histórico e o placar.
 *
 * Nenhuma opção vem marcada, como no "Fim da série": um Enter apressado não
 * decide pela pessoa. Fechar, Esc ou clicar fora é cancelar.
 */

export type ComoExcluir = { serie?: "esta" | "todas" };

const EVENTO = "fluxo:excluir-recorrente";

type Pedido = {
  tarefa: Task;
  /** Uma linha a mais no fim, como "Ana recebe um aviso." no pack de outra pessoa. */
  aviso?: string;
  responder: (r: ComoExcluir | null) => void;
};

/**
 * O que perguntar antes de excluir. Recorrente: a janela de "só esta ou a série
 * toda?". As outras: a `confirmacao` de quem chama, se houver; sem ela, nada a
 * perguntar. `null` é desistir.
 *
 * Uso: `const como = await perguntarComoExcluir(t, {...}); if (como) deleteTask(t.id, como);`
 */
export function perguntarComoExcluir(
  tarefa: Task,
  opcoes: { confirmacao?: OpcoesConfirmacao; aviso?: string } = {},
): Promise<ComoExcluir | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!tarefa.recurring) {
    if (!opcoes.confirmacao) return Promise.resolve({});
    return confirmar(opcoes.confirmacao).then((ok) => (ok ? {} : null));
  }
  return new Promise((resolve) => {
    const pedido: Pedido = { tarefa, aviso: opcoes.aviso, responder: resolve };
    window.dispatchEvent(new CustomEvent<Pedido>(EVENTO, { detail: pedido }));
  });
}

/** Montada uma vez, na raiz (`globais-do-app.tsx`). */
export function PortaDoExcluirRecorrente() {
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const atualRef = useRef<Pedido | null>(null);
  atualRef.current = pedido;

  useEffect(() => {
    const aoPedir = (e: Event) => {
      const novo = (e as CustomEvent<Pedido>).detail;
      if (!novo) return;
      // Um pedido novo com outro aberto: o de antes desiste, nunca exclui.
      atualRef.current?.responder(null);
      setPedido(novo);
    };
    window.addEventListener(EVENTO, aoPedir);
    return () => window.removeEventListener(EVENTO, aoPedir);
  }, []);

  if (!pedido) return null;
  const responder = (r: ComoExcluir | null) => {
    pedido.responder(r);
    setPedido(null);
  };
  return (
    <ExcluirRecorrenteDialog
      key={pedido.tarefa.id}
      tarefa={pedido.tarefa}
      aviso={pedido.aviso}
      aoEscolher={(serie) => responder({ serie })}
      aoCancelar={() => responder(null)}
    />
  );
}

function ExcluirRecorrenteDialog({
  tarefa,
  aviso,
  aoEscolher,
  aoCancelar,
}: {
  tarefa: Task;
  aviso?: string;
  aoEscolher: (serie: "esta" | "todas") => void;
  aoCancelar: () => void;
}) {
  const { tasks } = useFluxo();
  const [opcao, setOpcao] = useState<"esta" | "todas" | null>(null);
  const caixaRef = useRef<HTMLDivElement>(null);

  useEscFecha(true, aoCancelar);
  /* O foco vem para cá: a janela da tarefa, embaixo, também escuta o Esc, e
     ignora quando há um `alertdialog` aberto. */
  useEffect(() => caixaRef.current?.focus({ preventScroll: true }), []);

  const regra = descreverRecorrencia({ ...tarefa, dueDate: tarefa.dueDate ?? undefined });
  const dia = tarefa.dueDate
    ? new Date(tarefa.dueDate).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })
    : null;
  const concluida = tarefa.status === "concluida";
  const jaSegue = !concluida && temOcorrenciaDepois(tarefa, tasks);
  const proxima = concluida || jaSegue ? null : proximaOcorrencia(tarefa);

  // A mesma conta do servidor, para dizer o que acontece com a série.
  const detalheDeEsta = concluida
    ? "Sai só esta, que já foi concluída. A série continua como está."
    : jaSegue
      ? `Sai só ${dia ? `a do dia ${dia}` : "esta"}. A série segue com a próxima, que já existe.`
      : proxima
        ? `Sai só ${dia ? `a do dia ${dia}` : "esta"}. A série continua: a próxima é para ${dataLonga(proxima)}.`
        : "Sai só esta. Ela era a última da série: nenhuma nova será criada.";

  return (
    // z-460: acima da janela da tarefa (420) e do "Fim da série" (440), abaixo da confirmação (500).
    <div
      className="fixed inset-0 z-460 grid place-items-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        e.stopPropagation();
        // Clicar fora cancela, nunca exclui.
        if (e.target === e.currentTarget) aoCancelar();
      }}
    >
      <TravaScroll />
      <div
        ref={caixaRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="excluir-recorrente-titulo"
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl outline-none"
      >
        <div className="flex items-start gap-3 border-b border-border bg-gradient-to-r from-destructive/10 via-destructive/5 to-transparent p-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-destructive/15 text-destructive">
            <Trash2 className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="excluir-recorrente-titulo" className="text-sm font-semibold">
              Excluir uma tarefa que se repete
            </h2>
            <p className="truncate text-[11px] text-muted-foreground" title={tarefa.title}>
              {tarefa.title}
            </p>
          </div>
        </div>

        <div className="space-y-3 overflow-y-auto p-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Esta tarefa repete <strong className="text-foreground">{regra.toLowerCase()}</strong>. O
            que você quer excluir?
          </p>

          <div role="radiogroup" aria-label="O que excluir" className="space-y-2">
            <Opcao
              marcada={opcao === "esta"}
              aoMarcar={() => setOpcao("esta")}
              icone={<CalendarX2 className="h-4 w-4" />}
              titulo={dia && !concluida ? `Só esta, do dia ${dia}` : "Só esta"}
              detalhe={detalheDeEsta}
            />
            <Opcao
              marcada={opcao === "todas"}
              aoMarcar={() => setOpcao("todas")}
              icone={<Repeat className="h-4 w-4" />}
              titulo="A série toda"
              detalhe="Sai esta e as próximas que ainda não foram feitas, e a tarefa para de repetir. As já concluídas continuam no histórico e no placar."
            />
          </div>

          {aviso && <p className="text-[12px] text-muted-foreground">{aviso}</p>}
          <p className="text-[11px] text-muted-foreground">
            Se mudar de ideia, use o Desfazer do aviso que aparece em seguida.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border p-3">
          <button
            type="button"
            onClick={aoCancelar}
            className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => opcao && aoEscolher(opcao)}
            disabled={!opcao}
            className="inline-flex items-center gap-1.5 rounded-md bg-destructive px-3.5 py-1.5 text-sm font-semibold text-destructive-foreground shadow-sm transition hover:brightness-110 disabled:opacity-50"
          >
            {opcao === "esta"
              ? "Excluir só esta"
              : opcao === "todas"
                ? "Excluir a série toda"
                : "Escolha uma opção"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Opcao({
  marcada,
  aoMarcar,
  icone,
  titulo,
  detalhe,
}: {
  marcada: boolean;
  aoMarcar: () => void;
  icone: ReactNode;
  titulo: string;
  detalhe: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={marcada}
      onClick={aoMarcar}
      className={`flex w-full items-start gap-2.5 rounded-md border p-3 text-left transition ${
        marcada
          ? "border-destructive bg-destructive/5"
          : "border-border bg-secondary/40 hover:border-destructive/40"
      }`}
    >
      <span
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
          marcada ? "border-destructive" : "border-muted-foreground/50"
        }`}
      >
        {marcada && <span className="h-2 w-2 rounded-full bg-destructive" />}
      </span>
      <span className="text-muted-foreground">{icone}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{titulo}</span>
        <span className="block text-[11px] leading-relaxed text-muted-foreground">{detalhe}</span>
      </span>
    </button>
  );
}
